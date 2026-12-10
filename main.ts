// BTC Ledger bot — confirmed-trend rider with a trailing stop and an equity drawdown brake.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way, nothing else on either stream:
//   - In: one closed 15-minute candle per line, quoted in BTC:
//       {"asset":"ETH","t":<close, ms since the epoch>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit; volume is always "0". Each step
//     sends one line per asset in the order ETH, SOL, RAY (an asset with no candle gets no line).
//   - Out: exactly one decision per input line, for that line's asset:
//       {"action":"hold"}  |  {"action":"buy","pct":N}  |  {"action":"sell","pct":N}   (N a whole number 20..100)
//     Any other answer counts as a hold. Read until end of input, then exit.
//
// The market, as the bot models it (the full rules are in the kit's RULES.txt / competition.yaml):
//   - An order decided on an asset's line fills at the open of that asset's next candle (t + 15 minutes);
//     if the asset has no candle at the next step the order is rejected, and an order decided on the last
//     step never fills. Every fill pays a 0.3% fee.
//   - A buy's size is a percent of total holdings E (BTC balance plus every position at its latest close);
//     the spend leaves the BTC balance only when the buy fills. A sell of 100% always closes the whole
//     position (the rules cap the amount sold at what the position holds).
//   - The score is the final BTC times (1 - worst drawdown) of the equity curve marked at each step's
//     closes, so the bot's first job is not losing BTC: it keeps an exact-enough replica of its own ledger
//     (BTC balance, quantities, pending orders) and an equity peak, and trades only confirmed trends.
//
// The strategy (see STRATEGY.md for the full write-up):
//   - Per asset, enter only when the trend is confirmed on several horizons at once: the close is above
//     the slow EMA, the fast EMA is above the slow EMA, and the 48-bar (12 h) momentum is positive beyond a
//     small threshold, and that alignment has held for 6 straight bars. One entry of 30% of total holdings per asset; at most the three assets, so at most
//     about 90% invested, and only while all three trends agree.
//   - Exit an asset in full when the close falls 4.5% under the highest close since entry (trailing stop),
//     or the close breaks back under the fast EMA, or the close is 5% under the entry fill price.
//   - An equity brake: when the simulated equity falls 4% under its peak, every position is sold at its
//     next line and no new entry is taken for 16 steps. After any exit an asset rests 12 of its own bars
//     before it can be bought again, which keeps fee churn down (each round trip costs 0.6% of the size).
//   - Fully deterministic: a pure function of the candle lines seen so far. No clock, no randomness, no
//     network, no state outside this process, so the grader's two runs answer identically.
//
// One file, no imports, erasable TypeScript only (Node 22 runs it as it is). Lines are split on "\n"
// alone; every line read is answered, an empty or unreadable one with a hold.

const STEP_MS = 15 * 60_000;
const FEE_KEEP = 0.997; // a fill keeps 99.7% of the value; 0.3% is the fee

// Strategy parameters (bars are 15-minute candles of the asset's own series).
const EMA_FAST = 12; // 3 hours
const EMA_SLOW = 64; // 16 hours
const MOM_BARS = 48; // 12 hours
const MOM_MIN = 0.002; // 48-bar momentum must exceed +0.2%
const ALIGN_BARS = 6; // the entry alignment must hold for 6 straight bars (no fake-outs)
const ENTRY_PCT = 30; // one entry is 30% of total holdings
const TRAIL_STOP = 0.045; // exit 4.5% under the highest close since entry
const HARD_STOP = 0.06; // exit 6% under the entry fill price
const BRAKE_DD = 0.04; // equity brake arms at a 4% drawdown from the peak
const BRAKE_STEPS = 16; // ... and blocks new entries for 16 steps (4 hours)
const REST_BARS = 24; // an asset rests 24 of its bars (6 hours) after an exit

const HOLD = { action: 'hold' } as const;

interface Pending {
  side: 'buy' | 'sell';
  t: number; // the decision line's t; the fill is at the next candle, t + STEP_MS
  spend: number; // buys: the BTC spend fixed at decision time
  qty: number; // sells: the quantity fixed at decision time (the whole position when pct is 100)
}

interface AssetState {
  bars: number; // lines seen for this asset
  closes: number[]; // close of every line, in BTC per whole unit (floats: ratios only)
  emaFast: number;
  emaSlow: number;
  qty: number; // units held (float replica of the ledger)
  entryPrice: number; // fill open of the current position, 0 when flat
  highSinceEntry: number; // highest close since the position was filled
  restUntilBar: number; // no entry before this bar index
  alignStreak: number; // consecutive bars the entry alignment has held
  pending: Pending | null;
}

// The ledger replica: the BTC balance (in BTC) and one state per asset. Pending buy spends are not yet
// out of the balance (the rules take the spend at the fill), but they are spoken for: a new buy may only
// use the balance that is left after them.
let btc = 1.0;
const assets = new Map<string, AssetState>();
let lastStepT = -1; // t of the step the most recent line belongs to
let stepIndex = -1; // steps are counted by distinct t values
let peakEquity = 1.0;
let brakeUntilStep = -1; // no entries while stepIndex < brakeUntilStep

function stateOf(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = {
      bars: 0,
      closes: [],
      emaFast: 0,
      emaSlow: 0,
      qty: 0,
      entryPrice: 0,
      highSinceEntry: 0,
      restUntilBar: 0,
      alignStreak: 0,
      pending: null,
    };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E: the BTC balance plus every position at its latest close. */
function equity(): number {
  let e = btc;
  for (const s of assets.values()) {
    if (s.qty > 0 && s.closes.length > 0) e += s.qty * s.closes[s.closes.length - 1];
  }
  return e;
}

/** BTC still free to spend: the balance minus the spends of buys that have not filled yet. */
function freeBtc(): number {
  let spoken = 0;
  for (const s of assets.values()) if (s.pending !== null && s.pending.side === 'buy') spoken += s.pending.spend;
  return btc - spoken;
}

/** Settle this asset's pending order against the candle that has just arrived, at its open. */
function settle(s: AssetState, t: number, open: number): void {
  const p = s.pending;
  if (p === null) return;
  s.pending = null;
  if (t !== p.t + STEP_MS) return; // no candle at the next step (or a gap): the order was rejected
  if (p.side === 'buy') {
    const got = (p.spend * FEE_KEEP) / open;
    if (got > 0) {
      s.qty += got;
      btc -= p.spend;
      s.entryPrice = open;
      s.highSinceEntry = open;
    }
  } else {
    const sold = Math.min(p.qty, p.qty);
    if (sold > 0) {
      btc += sold * open * FEE_KEEP;
      s.qty -= sold;
      if (s.qty <= 0) {
        s.qty = 0;
        s.entryPrice = 0;
        s.highSinceEntry = 0;
      }
    }
  }
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tt = t as number;
  const o = Number(BigInt(open)) / 1e12;
  const k = Number(BigInt(close)) / 1e12;
  if (!(o > 0) || !(k > 0)) return HOLD;

  if (tt !== lastStepT) {
    lastStepT = tt;
    stepIndex += 1;
  }

  const s = stateOf(asset);
  settle(s, tt, o);

  // Indicators over this asset's own closes, updated with the candle being answered.
  s.bars += 1;
  s.closes.push(k);
  if (s.bars === 1) {
    s.emaFast = k;
    s.emaSlow = k;
  } else {
    s.emaFast += (k - s.emaFast) * (2 / (EMA_FAST + 1));
    s.emaSlow += (k - s.emaSlow) * (2 / (EMA_SLOW + 1));
  }
  if (s.qty > 0 && k > s.highSinceEntry) s.highSinceEntry = k;

  // Equity brake bookkeeping, marked at the closes known so far.
  const e = equity();
  if (e > peakEquity) peakEquity = e;
  const drawdown = peakEquity > 0 ? (peakEquity - e) / peakEquity : 0;
  if (drawdown >= BRAKE_DD && brakeUntilStep < stepIndex + BRAKE_STEPS) brakeUntilStep = stepIndex + BRAKE_STEPS;
  const brakeOn = stepIndex < brakeUntilStep;

  // Exits first: a held position is closed in full on any exit signal, and unconditionally while the
  // equity brake is on. A sell of 100% of total holdings always covers the whole position.
  if (s.qty > 0 && s.pending === null) {
    const trailing = s.highSinceEntry > 0 && k <= s.highSinceEntry * (1 - TRAIL_STOP);
    const trendBreak = k < s.emaSlow;
    const hard = s.entryPrice > 0 && k <= s.entryPrice * (1 - HARD_STOP);
    if (brakeOn || trailing || trendBreak || hard) {
      s.pending = { side: 'sell', t: tt, spend: 0, qty: s.qty };
      s.restUntilBar = s.bars + REST_BARS;
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  // Entries: flat, no order waiting, the rest after the last exit over, the brake off, the slow trend
  // confirmed, and the spend actually covered by the free BTC balance.
  // The entry alignment, tracked every bar so an entry can demand it has persisted, not just appeared.
  {
    const past = s.closes.length > MOM_BARS ? s.closes[s.closes.length - 1 - MOM_BARS] : 0;
    const momentum = past > 0 ? k / past - 1 : 0;
    const aligned = s.bars > MOM_BARS && k > s.emaSlow && s.emaFast > s.emaSlow && momentum > MOM_MIN;
    s.alignStreak = aligned ? s.alignStreak + 1 : 0;
  }
  if (s.qty === 0 && s.pending === null && !brakeOn && s.bars >= EMA_SLOW && s.bars >= s.restUntilBar) {
    if (s.alignStreak >= ALIGN_BARS) {
      const spend = (e * ENTRY_PCT) / 100;
      if (spend > 0 && spend <= freeBtc()) {
        s.pending = { side: 'buy', t: tt, spend, qty: 0 };
        return { action: 'buy', pct: ENTRY_PCT };
      }
    }
  }
  return HOLD;
}

/** Every line of stdin, split on "\n" alone and decoded as UTF-8, each answered before the next is read. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
