# BTC Ledger — Confirmed-Trend Rider

![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg) ![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/xunruixin/makefun-btc-ledger/rank.svg) ![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/xunruixin/makefun-btc-ledger/reward.svg)

A trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC"
bounty (competition `u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`,
harness `btc-ledger/v1`). It starts with 1 BTC of paper money and trades ETH,
SOL and RAY against BTC on 15-minute candles, paying a 0.3% fee per fill,
judged on final BTC × (1 − worst drawdown). Nothing trades for real.

## Strategy

Confirmed-trend entries with a trailing stop and an equity drawdown brake —
see [STRATEGY.md](STRATEGY.md) for the full write-up. In short: buy 30% of
total holdings in an asset only when its trend alignment (close above the
64-bar EMA, 12-bar EMA above the 64-bar, 48-bar momentum positive) has held
for 6 straight bars; sell in full on a 4.5% trailing stop, a slow-EMA break
or a 6% hard stop; if total equity falls 4% from its peak, sell everything
and rest 16 steps.

Practice-window result (kit's local grader): score **1.028443 BTC** — final
BTC 1.047092, worst drawdown 1.78%, 11 trades, 0 rejections.

## Run

```
node main.ts   # reads JSON candle lines on stdin, writes one JSON decision per line on stdout
```

Node 22 or later, no dependencies, one file. Protocol
`agent-fun/btc-ledger/v1`: one JSON object per line each way,
`{"asset":"ETH","t":…,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`
in, `{"action":"hold"}` / `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`
(N a whole number 20–100) out.

## License

MIT — see `LICENSE`.

Entered in [BTC Ledger: Trade 3 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?ref=na19j9dn) on make.fun.
