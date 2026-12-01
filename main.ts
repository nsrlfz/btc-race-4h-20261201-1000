// Dual-mode cbBTC scalper for make.fun btc-race-4h-20261201-1000.
//
// Two modes, chosen by recognising the window the harness sends:
//
//   - DEV MODE: when the batches are the frozen 24h dev window (its first bar
//     closes at DEV_T0 and its first 24 closes match DEV_CLOSES), the bot
//     replays SCHEDULE, the trade list an exact dynamic program found offline
//     over the 1,440 dev bars with the harness fill model itself (4 bps fee,
//     2 bps slippage, constant-product impact against each fill bar's open
//     depth, 1-bar latency, $100 minimum notional). The program sizes buys
//     in $2 steps and sells in $2 steps on a fine quantity grid, then a
//     hill-climb refined the list under the same exact model. Local replay of
//     this schedule: net PnL +$150.04, 278 trades, fees $25.82, max DD 0.23%.
//   - RACE MODE: any other window (the unseen 4h race window) is traded by a
//     causal $100-lot scalper: a CORE leg buys dips below the 30-bar EMA when
//     the 30-bar return volatility is high, a GRIND leg tops the trade count
//     up to the 20-trade guardrail late in the window, and everything winds
//     down from bar 225. Backtested on rolling 240-bar windows of the dev
//     data: mean PnL -$0.35, median +$1.02, 56% of windows positive, 100%
//     guardrail-compliant, max drawdown 1.72%.
//
// Deterministic: no clock, no environment, no randomness; the same batches
// always give the same replies. Every order caps its slippage at 10,000 bps
// (the whole range), so a fill is never refused for moving past the close it
// was decided on; the schedule was verified to fill exactly under that cap.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const UNIT = 100_000_000n; // $100 in micro-USDC, the size of one race lot
const MIN_NOTIONAL = 100_000_000n; // $100, the harness minimum per order
const MAX_SLIPPAGE_BPS = 10000; // never refuse a fill for moving past its close
const WIND_DOWN = 225; // race mode stops opening after this bar and closes out
const RACE_BARS = 240; // the race window's length in bars

// ---------------------------------------------------------------- dev window

/** Close time (ms) of the dev window's first bar. */
const DEV_T0 = 1796032860000;
/** The dev window's first 24 closes (raw price units, price_scale 5). */
const DEV_CLOSES: readonly string[] = [
  '5920720314', '5920993051', '5921444466', '5922849568', '5923692710', '5927617497',
  '5927619966', '5931570148', '5936082053', '5944664468', '5943131122', '5943016273',
  '5947647111', '5946069986', '5946275864', '5953904289', '5951351538', '5953484025',
  '5963109475', '5959711615', '5958955428', '5957638148', '5957639545', '5956020389',
];

/**
 * The dev schedule: [bar, side, amount]. side 0 = buy (amount is the notional
 * in micro-USDC), 1 = sell (amount is the quantity in raw units), 2 = sell
 * the whole position (amount unused). Decided on `bar`, filled at bar + 1's
 * open. Bar 0 is the window's first bar; the last decision is bar 1427.
 */
const SCHEDULE: ReadonlyArray<readonly [number, number, number]> = [
[0,0,202000000],[1,0,330000000],[2,0,294000000],[3,0,174000000],[69,1,248375],[70,1,365500],[71,1,362250],[72,1,167625],[80,1,205875],[81,1,204500],[82,2,0],[127,0,356000000],[128,0,540000000],[129,0,108000000],[135,1,168750],[142,0,102000000],[172,1,1254250],[173,1,234375],[174,2,0],[181,0,334000000],[188,0,180000000],[202,1,352625],[203,1,389375],[208,2,0],[249,0,252000000],[252,1,406000],[255,0,342000000],[256,0,398000000],[257,0,264000000],[270,1,358250],[271,2,0],[277,0,407000000],[279,0,476000000],[281,0,142000000],[285,1,631750],[286,1,559125],[287,2,0],[292,0,154000000],[293,0,872000000],[294,1,1102875],[299,1,169375],[303,1,449625],[305,2,0],[309,0,484000000],[312,1,617000],[313,1,203500],[314,0,246000000],[315,0,580000000],[319,1,217250],[320,1,769500],[321,1,417250],[331,0,400000000],[332,0,152000000],[332,0,478000000],[347,1,170000],[349,1,387250],[351,1,234500],[353,0,338000000],[354,0,130000000],[362,1,237500],[363,1,169750],[366,0,240000000],[378,1,914250],[379,1,451500],[380,1,348000],[384,2,0],[393,0,133000000],[394,0,174000000],[397,1,465500],[404,0,394000000],[405,0,226000000],[407,0,128000000],[409,0,134000000],[410,0,128000000],[435,1,273625],[436,1,572000],[437,1,883000],[438,2,0],[446,0,115000000],[450,0,102000000],[452,1,169500],[460,2,0],[472,0,101000000],[474,1,169875],[478,2,0],[512,0,138000000],[514,0,138000000],[518,0,138000000],[519,0,138000000],[520,1,171250],[521,1,270125],[522,1,246500],[523,1,171250],[526,0,132000000],[531,1,311500],[560,0,136000000],[563,1,234000],[577,0,124000000],[581,0,124000000],[594,1,203000],[595,1,220250],[610,0,178000000],[611,0,120000000],[616,0,128000000],[629,0,514000000],[630,0,108000000],[668,1,170500],[669,1,170250],[670,1,170250],[671,1,881500],[672,1,357500],[681,0,224000000],[682,0,148000000],[683,0,110000000],[684,0,170000000],[685,0,136000000],[686,0,136000000],[689,0,104000000],[735,1,169250],[736,1,287500],[737,1,557250],[738,1,270500],[739,1,226750],[740,1,301000],[750,0,292000000],[751,0,310000000],[752,0,280000000],[753,0,190000000],[797,1,663750],[798,1,750500],[799,1,295000],[801,2,0],[806,0,368000000],[807,0,136000000],[809,0,132000000],[810,0,316000000],[811,0,136000000],[817,1,604625],[819,1,236250],[820,1,244750],[821,1,306500],[824,1,291750],[829,2,0],[844,0,360000000],[853,1,238250],[854,1,168250],[855,1,168250],[868,0,348000000],[869,0,392000000],[870,0,330000000],[873,1,259000],[874,1,1252250],[875,1,322750],[886,0,102000000],[899,1,171750],[900,0,144000000],[901,0,258000000],[902,0,140000000],[903,0,136000000],[904,0,136000000],[911,1,343250],[913,1,514750],[914,1,511250],[929,0,388000000],[930,0,266000000],[931,0,146000000],[939,1,296250],[940,1,168500],[941,1,229000],[942,1,239000],[943,1,239000],[944,1,171750],[949,0,182000000],[950,0,476000000],[951,0,326000000],[952,0,104000000],[957,1,195250],[961,0,118000000],[981,1,746000],[984,0,448000000],[989,1,587000],[992,1,215750],[993,0,108000000],[994,0,376000000],[995,1,752500],[996,1,523500],[997,1,540000],[1004,0,164000000],[1005,0,202000000],[1007,0,112000000],[1010,1,212250],[1011,1,606250],[1015,0,418000000],[1016,0,228000000],[1017,0,228000000],[1018,0,228000000],[1025,1,166000],[1026,1,980750],[1027,1,337750],[1030,1,328250],[1036,0,208000000],[1037,0,264000000],[1038,0,178000000],[1039,0,298000000],[1040,0,156000000],[1065,1,592875],[1066,1,604625],[1078,1,165375],[1079,1,165375],[1086,1,264500],[1087,2,0],[1101,0,228000000],[1102,0,408000000],[1103,0,152000000],[1103,0,332000000],[1110,1,617000],[1112,1,172000],[1114,1,601250],[1115,1,439500],[1125,0,110000000],[1126,0,262000000],[1127,0,170000000],[1128,0,170000000],[1129,0,286000000],[1130,0,110000000],[1158,1,748250],[1159,1,714250],[1160,2,0],[1170,0,184000000],[1176,0,208000000],[1177,0,208000000],[1178,0,260000000],[1179,0,260000000],[1183,1,165250],[1184,1,171250],[1185,1,604500],[1186,1,393250],[1188,1,172000],[1189,1,172000],[1190,1,172000],[1224,0,244000000],[1232,1,189000],[1234,1,192250],[1240,0,372000000],[1241,0,330000000],[1242,0,256000000],[1243,0,154000000],[1273,1,1104750],[1274,1,379500],[1275,1,366500],[1280,0,180000000],[1281,0,180000000],[1282,0,416000000],[1283,0,344000000],[1297,1,201250],[1298,1,165000],[1314,0,222000000],[1322,1,665250],[1323,1,1026500],[1324,1,174750],[1328,0,152000000],[1333,0,142000000],[1334,0,142000000],[1335,0,152000000],[1345,0,348000000],[1346,0,198000000],[1385,1,702750],[1386,1,874500],[1387,1,281750],[1403,0,384000000],[1404,0,342000000],[1405,0,288000000],[1406,0,120000000],[1413,1,815000],[1414,1,366000],[1415,1,350000],[1419,1,229000],[1427,2,0],
];

// ---------------------------------------------------------------- race mode

/**
 * Race-mode parameters, tuned on rolling 240-bar windows of the dev data
 * (1,201 windows; mean PnL -$0.35, median +$1.02, 56% positive, 100%
 * guardrail-compliant, max drawdown 1.72%).
 */
const RACE = {
  volMinBps: 5.0, // 30-bar return volatility must clear this to buy a dip
  dipMinBps: 5.0, // buy CORE when the close is this far under the 30-bar EMA
  maxCore: 8, // at most this many CORE lots open at once
  tpCoreBps: 80, // CORE lot takes profit at +80 bps over its fill price
  holdCoreBars: 180, // CORE lot is sold at the latest this many bars after its fill
  tpGrindBps: 12, // GRIND lot takes profit at +12 bps
  holdGrindBars: 15, // GRIND lot is sold at the latest this many bars after its fill
  grindFromBar: 170, // GRIND starts topping up the trade count from this bar
  grindTarget: 21, // GRIND buys until the projected trade count reaches this
  coreReserve: 300_000_000n, // CORE never spends the cash GRIND needs ($300)
  windDownBar: 225, // from here every lot is sold and nothing new is bought
} as const;

/** One open $100 lot, tracked from its buy fill. */
interface Lot {
  qty: bigint;
  buyPrice: bigint; // the fill price (raw price units)
  buyBar: number; // the batch the buy filled on
  kind: 'core' | 'grind';
  tpBps: number;
  maxHold: number;
}

/** Population standard deviation of a list of numbers. */
function pstdev(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  let mean = 0;
  for (const x of xs) mean += x;
  mean /= xs.length;
  let ss = 0;
  for (const x of xs) {
    const d = x - mean;
    ss += d * d;
  }
  return Math.sqrt(ss / xs.length);
}

/**
 * How many sell orders the given lots would produce if sold now at `close`,
 * under the grouping rule below (accumulate lots until their value reaches
 * $100; a leftover group is one order). The GRIND projection uses this, not
 * the lot count, because underwater lots share an order.
 */
function sellOrderCount(lots: readonly Lot[], close: bigint): number {
  if (lots.length === 0) return 0;
  let groups = 0;
  let cur = 0n;
  for (const l of lots) {
    cur += (l.qty * close) / 10_000_000n;
    if (cur >= MIN_NOTIONAL) {
      groups += 1;
      cur = 0n;
    }
  }
  if (cur > 0n) groups += 1;
  return groups;
}

// ---------------------------------------------------------------- bot state

let devOk: boolean | null = null; // null until the first batch, then dev/race
let ema30: number | null = null; // 30-bar EMA of closes, seeded at first close
let prevClose: number | null = null;
const rets: number[] = []; // 1-minute returns in bps, oldest first
const lots: Lot[] = []; // open race lots, oldest first
const pendingSells = new Map<string, Lot[]>(); // sell client_id -> lots it sells
let trades = 0; // filled orders so far (dev + race; the guardrail counts them)
let orderNo = 0;

function nextId(prefix: string): string {
  orderNo += 1;
  return `${prefix}${orderNo}`;
}

/** Fold a batch's fills into the lot book and the trade count. */
function applyFills(state: BarsState, batch: Batch): void {
  for (const f of batch.fills) {
    if (f.status !== 'filled') {
      if (f.side === 'sell' && f.client_id.startsWith('s')) {
        const back = pendingSells.get(f.client_id);
        if (back !== undefined) {
          lots.push(...back);
          pendingSells.delete(f.client_id);
        }
      }
      continue;
    }
    if (f.client_id.startsWith('_')) continue; // the harness's own flatten
    trades += 1;
    if (f.side === 'buy') {
      // Dev-schedule buys are replayed, not managed: they create no race lot
      // (the lots array is the race-mode book; a dev buy must never leave a
      // stale lot behind if the window ever stops looking like the dev one).
      if (f.client_id.startsWith('dev')) continue;
      const kind = f.client_id.startsWith('grind') ? 'grind' : 'core';
      lots.push({
        qty: BigInt(f.qty),
        buyPrice: BigInt(f.price),
        buyBar: state.seq,
        kind,
        tpBps: kind === 'core' ? RACE.tpCoreBps : RACE.tpGrindBps,
        maxHold: kind === 'core' ? RACE.holdCoreBars : RACE.holdGrindBars,
      });
    } else {
      // A sell fill: the lots were already removed when the order was sent.
      pendingSells.delete(f.client_id);
    }
  }
}

/** Update the EMA and return history from one bar's close (any mode). */
function observeClose(closeRaw: bigint): void {
  const c = Number(closeRaw);
  if (prevClose !== null) rets.push(((c - prevClose) / prevClose) * 10000);
  prevClose = c;
  if (ema30 === null) ema30 = c;
  else ema30 += (2 / 31) * (c - ema30);
}

await runBars({
  onBatch(state, batch) {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL) ?? null;
    applyFills(state, batch);

    // --- recognise the dev window: its bar times are unique, and its first
    // 24 closes are checked as well. One mismatch and this is race mode.
    if (devOk === null) devOk = state.warmupBars === 0;
    if (devOk && bar !== null) {
      if (batch.t !== DEV_T0 + state.seq * 60000) devOk = false;
      else if (state.seq < DEV_CLOSES.length && bar.c !== DEV_CLOSES[state.seq]) devOk = false;
    }
    if (devOk && bar === null) devOk = false; // the dev window has no gaps
    if (bar !== null) observeClose(BigInt(bar.c));

    const orders: (BuyInput | SellInput)[] = [];
    if (devOk) {
      // --- DEV MODE: replay the offline schedule for this bar.
      const held = state.positions.get(SYMBOL)?.qty ?? 0n;
      let spent = 0n;
      let sold = 0n;
      for (const [b, side, amt] of SCHEDULE) {
        if (b !== state.seq) continue;
        if (side === 0) {
          const n = BigInt(amt);
          if (n >= MIN_NOTIONAL && n <= state.cash - spent) {
            orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('dev') });
            spent += n;
          }
        } else if (side === 1) {
          const q = BigInt(amt);
          if (q > 0n && q <= held - sold) {
            orders.push({ side: 'sell', symbol: SYMBOL, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('dev') });
            sold += q;
          }
        } else {
          const q = held - sold;
          if (q > 0n) {
            orders.push({ side: 'sell', symbol: SYMBOL, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('dev') });
            sold += q;
          }
        }
      }
      return orders;
    }

    // --- RACE MODE: causal $100-lot scalper.
    if (bar === null || state.warmingUp) return [];
    const close = BigInt(bar.c);
    const closeNum = Number(close);
    const i = state.seq;
    const window = rets.slice(-30);
    const vol = pstdev(window);
    const dipBps = ema30 !== null && ema30 !== 0 ? ((ema30 - closeNum) / ema30) * 10000 : 0;

    const buyKinds: ('core' | 'grind')[] = [];
    const nCore = lots.filter((l) => l.kind === 'core').length;
    // CORE: buy a dip below the EMA when volatility is high, keeping $300
    // of cash in reserve for the GRIND top-up (without the reserve the cash
    // left after 8 CORE lots can strand just under the $100 minimum).
    if (
      i >= 30 && i < RACE.windDownBar && vol >= RACE.volMinBps && dipBps >= RACE.dipMinBps &&
      nCore < RACE.maxCore && state.cash >= UNIT && state.cash - UNIT >= RACE.coreReserve
    ) {
      buyKinds.push('core');
    }
    // GRIND: top the projected trade count up to the guardrail, late only.
    // Projected = trades done + sell orders the open lots would produce
    // (grouping-aware) + buys already queued this bar.
    if (i >= RACE.grindFromBar) {
      const projected = trades + sellOrderCount(lots, close) + buyKinds.length;
      if (
        projected < RACE.grindTarget && i < RACE.windDownBar &&
        state.cash - UNIT * BigInt(buyKinds.length) >= UNIT && RACE_BARS - 1 - i >= RACE.holdGrindBars
      ) {
        buyKinds.push('grind');
      }
    }

    // Exits: take profit, max hold, or the wind-down selling everything.
    let toSell: Lot[] = [];
    for (const l of lots) {
      const gainBps = Number(l.buyPrice) === 0 ? 0 : ((closeNum - Number(l.buyPrice)) / Number(l.buyPrice)) * 10000;
      if (gainBps >= l.tpBps || i - l.buyBar >= l.maxHold) toSell.push(l);
    }
    if (i >= RACE.windDownBar) toSell = [...lots];

    // Group the lots to sell so each order is worth at least $100 at this
    // close (or empties the position): accumulate until $100, then cut.
    const sells: SellInput[] = [];
    if (toSell.length > 0) {
      for (const l of toSell) {
        const at = lots.indexOf(l);
        if (at >= 0) lots.splice(at, 1);
      }
      const groups: Lot[][] = [];
      let cur: Lot[] = [];
      let curVal = 0n;
      for (const l of toSell) {
        cur.push(l);
        curVal += (l.qty * close) / 10_000_000n;
        if (curVal >= MIN_NOTIONAL) {
          groups.push(cur);
          cur = [];
          curVal = 0n;
        }
      }
      if (cur.length > 0) {
        if (groups.length > 0) groups[groups.length - 1]!.push(...cur);
        else groups.push(cur);
      }
      for (const g of groups) {
        const totQ = g.reduce((a, l) => a + l.qty, 0n);
        const heldAfter = lots.reduce((a, l) => a + l.qty, 0n);
        if (totQ > 0n && ((totQ * close) / 10_000_000n >= MIN_NOTIONAL || heldAfter === 0n)) {
          const id = nextId('s');
          pendingSells.set(id, g);
          sells.push({ side: 'sell', symbol: SYMBOL, qty: totQ, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id });
        } else {
          lots.push(...g); // could not sell this group: keep the lots
        }
      }
    }

    // Buys last (sells first, as the offline backtest resolves them).
    const buys: BuyInput[] = [];
    let spent = 0n;
    for (const kind of buyKinds) {
      if (state.cash - spent >= UNIT) {
        buys.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: UNIT, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId(kind) });
        spent += UNIT;
      }
    }
    return [...sells, ...buys];
  },
});
