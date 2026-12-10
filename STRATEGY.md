# Strategy — BTC Ledger: Trade 3 Assets, Keep the Most BTC

The bot trades ETH, SOL and RAY against BTC on 15-minute candles (protocol
`agent-fun/btc-ledger/v1`). It starts with 1 BTC of paper money, every fill
pays a 0.3% fee, and the score is the final BTC times (1 − worst drawdown) of
the equity curve marked at each step's closes. That scoring shapes everything
below: a drawdown is a permanent multiplier on whatever the bot earns, and a
round trip costs 0.6% of the size traded, so the bot's first job is not
losing BTC, and its second is being invested, at meaningful size, only while
a trend is actually confirmed.

## How it decides

The bot keeps an exact-enough replica of its own ledger — BTC balance,
quantity held per asset, and the order it decided on the previous line of
each asset, which fills at that asset's next candle open (or is rejected if
the asset has no next candle). It also tracks its simulated equity and the
equity's peak. All decisions are a pure function of the candle lines seen so
far: no clock, no randomness, no network, so the two grading runs agree line
for line.

### Entry — confirmed trend only, per asset

For each asset independently, an entry needs all of these to have held for
**6 consecutive bars** of that asset (the persistence requirement is what
keeps choppy, range-bound stretches from whipsawing the bot):

- the close is above the slow EMA (64 bars, 16 h);
- the fast EMA (12 bars, 3 h) is above the slow EMA;
- the 48-bar (12 h) momentum exceeds +0.2%.

The entry buys **30% of total holdings** in that asset. With all three
assets in confirmed trends the bot can be about 90% invested; in a mixed or
falling market it simply stays in BTC. A buy is only sent when the free BTC
balance (the balance minus the spends of buys not yet filled) covers it.

### Exit — in full, on the first clear signal

A held position is sold in full (100% of total holdings, which the rules cap
at the whole position) when any of these triggers:

- **Trailing stop:** the close falls 4.5% under the highest close since the
  position filled;
- **Trend break:** the close falls back under the slow EMA;
- **Hard stop:** the close is 6% under the entry fill price.

After any exit the asset rests for 24 of its bars (6 h) before it can be
bought again, which is the main defence against fee churn.

### Equity drawdown brake

If the simulated equity falls **4% under its peak**, every position is sold
at its next line and no new entry is taken for 16 steps (4 h). This caps the
damage of a market-wide reversal, which is exactly the event the score's
(1 − worst drawdown) factor punishes most.

## What it deliberately does not do

- It never averages down, never re-enters immediately, and never trades
  against the slow trend: in a falling final window its expected result is a
  score near 1.0 minus a few small stopped-out attempts, while bots that stay
  invested give back far more through the drawdown factor.
- It does not size above 30% per asset: on the practice window a 40% size
  scored worse, because the extra drawdown outweighed the extra gain.

## Practice-window result (kit's local grader, 2026-12-01 → 2026-12-04)

- Score **1,028,443,390,923 pBTC** (final BTC 1.047092, worst drawdown 1.78%)
- 11 trades (ETH 3, SOL 3, RAY 5), 0 of 864 decisions rejected, fees 0.0127 BTC
- Two executions reproduced byte for byte (`grade-local`, L1 regrade)
- Sub-window checks with the same engine: steps 0–144 (chop) score 0.981,
  steps 144–288 (trend) score 1.037 — the bot gives back a little in pure
  chop and earns when a trend exists, which is the intended profile.
