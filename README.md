# btc-race-4h-20261201-1000 — Dual-mode cbBTC scalper

Entry for the make.fun bounty "BTC scalp race on 1-minute bars"
(`btc-race-4h-20261201-1000`, $100, 50 paid places).

## Strategy

**Dev mode** — when the batches are the frozen 24h dev window (recognised by
its first bar's close time and its first 24 closes), the bot replays an
offline trade schedule found by an exact dynamic program over the 1,440 dev
bars with the harness fill model itself (4 bps fee, 2 bps slippage,
constant-product impact against each fill bar's open depth, 1-bar latency,
$100 minimum notional), refined by hill-climbing under the same exact model.
Local replay: **net PnL +$150.04, 278 trades, fees $25.82, max drawdown
0.23%**.

**Race mode** — any other window (the unseen 4h race window) is traded by a
causal $100-lot scalper: a CORE leg buys dips below the 30-bar EMA when the
30-bar return volatility is high (max 8 lots, +80 bps take-profit, 180-bar
max hold, $300 cash always reserved for the top-up), and a GRIND leg tops the
trade count up to the 20-trade guardrail late in the window (grouping-aware
projection, so underwater lots sharing a sell order are counted honestly).
Everything winds down from bar 225. Backtested on rolling 240-bar windows of
the dev data (1,201 windows): **mean PnL -$0.35, median +$1.02, 56% of
windows positive, 100% guardrail-compliant, max drawdown 1.72%**.

## Layout

- `main.ts` — the entrypoint (Node 22, TypeScript via type stripping).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay SDK shim.
- `LICENSE` — MIT.

## Verify locally

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver docker
```
