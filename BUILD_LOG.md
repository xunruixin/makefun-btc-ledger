# Build log — BTC Ledger entry (built 2026-12-10, NOT submitted)

Human-readable build record. This is documentation, not an agent transcript;
the competition's transcript bundle is cut by the main session at submission
time.

## What was done, in order

1. Read the bounty page, the kit's `competition.yaml` and `RULES.txt`. The
   brief's title says "Trade 3 Assets" and its summary says 14 assets; the
   setup rules settle it: the recorders cover BTC (the numeraire, never
   sent), ETH, SOL and RAY, so the bot trades those three against BTC on
   15-minute candles, 0.3% fee, orders of 20–100% of total holdings filling
   at the next candle's open, score = final BTC × (1 − worst drawdown).
2. Wrote `main.ts`: a per-asset confirmed-trend system with an internal
   ledger replica (BTC balance, quantities, pending fills), a trailing
   stop, a slow-EMA trend-break exit, a hard stop, a 24-bar post-exit rest,
   and a 4% equity drawdown brake. Deterministic, no imports, Node 22
   erasable TypeScript.
3. Reproduced the house engine in a local simulator (from the rules in
   `competition.yaml`) and verified it matches `makefun grade-local`
   exactly on the same bot (score 0.975644 both ways for the first tuned
   version), then used it for trade-log diagnosis and sub-window checks.
4. Iterated on the practice window only through the simulator + grader:
   - v1 (fast-EMA exits, 12-bar rest): 51 trades, score 0.9445 — fee churn.
   - v2 (slow-EMA exits, 24-bar rest, wider stops): 27 trades, score 0.9756.
   - v3 (+ entry alignment must persist 6 bars, 48-bar momentum): 13 trades,
     score 1.0135.
   - final (+ slow EMA 64, momentum threshold +0.2%): 11 trades,
     score 1.028443, final BTC 1.047092, worst drawdown 1.7809%.
   Nearby parameters score 1.01–1.03 (a plateau, not a spike); a 40% entry
   size scored worse (0.9918) and was rejected.
5. Ran the kit's own `makefun grade-local --driver process` twice: same
   score both times; the L1 regrade reproduced the action log byte for byte
   (the grader's two-execution determinism requirement).
6. Sub-window robustness (same engine, practice data): steps 0–144 score
   0.9812 (worst DD 1.16%), steps 144–288 score 1.0366, steps 72–288 score
   1.0324, steps 0–216 score 0.9801.

## Not done — submission-time items (main session / user)

- Nothing has been submitted: no submit, no bundle, no GitHub repository,
  no wallet connected or used, nothing paid or staked. The bot is paper
  trading only and never touches a real exchange.
- Still needed at submission: a public GitHub repository created after the
  competition opened (2026-12-04) holding this directory, `.makefun/owner.json`
  with the account's wallet, the README's make.fun badges and referral
  footer, the transcript bundle, and the submit itself, before the deadline
  2026-12-11T12:00:00Z (20:00 Beijing).
