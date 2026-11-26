/**
 * @splitlab/stats — the statistics behind Splitlab's planner and Lab.
 *
 * Pure TypeScript, no dependencies, deterministic for a given seed. Bayesian quantities use Beta(1,1)
 * priors on conversion rates, matching how Bayesian A/B engines (including Flagsmith's) report "chance to win".
 */
import type { PlanInputs } from '@splitlab/experiment';

export type Rng = () => number;

export interface ArmData {
  conversions: number;
  trials: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Random numbers
// ---------------------------------------------------------------------------------------------------------------

/** Small, fast, seedable PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal via Box-Muller (one value per call; simple and adequate here). */
export function sampleNormal(rng: Rng): number {
  let u = rng();
  while (u <= Number.EPSILON) u = rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Gamma(shape, 1) via Marsaglia & Tsang (2000), with the shape<1 boost. */
export function sampleGamma(shape: number, rng: Rng): number {
  if (!(shape > 0)) throw new RangeError(`gamma shape must be > 0, got ${shape}`);
  if (shape < 1) {
    let u = rng();
    while (u <= Number.EPSILON) u = rng();
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = sampleNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(a: number, b: number, rng: Rng): number {
  const x = sampleGamma(a, rng);
  const y = sampleGamma(b, rng);
  return x / (x + y);
}

// ---------------------------------------------------------------------------------------------------------------
// Normal distribution helpers
// ---------------------------------------------------------------------------------------------------------------

/** Standard normal CDF (Abramowitz & Stegun 7.1.26 on erf, |error| < 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf =
    1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Inverse standard normal CDF (Acklam's rational approximation, relative error < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError(`quantile p must be in (0,1), got ${p}`);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let q: number;
  let r: number;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p <= 1 - pl) {
    q = p - 0.5;
    r = q * q;
    return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
      (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
}

function quantileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

function checkArm(arm: ArmData): void {
  if (!Number.isFinite(arm.trials) || !Number.isFinite(arm.conversions) || arm.trials < 0 || arm.conversions < 0 || arm.conversions > arm.trials) {
    throw new RangeError(`invalid arm data: ${arm.conversions}/${arm.trials}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Posterior summaries
// ---------------------------------------------------------------------------------------------------------------

/** Beta posterior for a conversion rate with a 95% equal-tailed credible interval. */
export function betaPosterior(
  conversions: number,
  trials: number,
  prior: { a: number; b: number } = { a: 1, b: 1 },
): { a: number; b: number; mean: number; lo: number; hi: number } {
  checkArm({ conversions, trials });
  const a = prior.a + conversions;
  const b = prior.b + trials - conversions;
  const mean = a / (a + b);
  // Interval by Monte Carlo with a fixed seed: deterministic and accurate to ~3 decimals.
  const rng = mulberry32(0x5eed ^ (conversions * 7919 + trials));
  const draws: number[] = new Array(4000);
  for (let i = 0; i < draws.length; i++) draws[i] = sampleBeta(a, b, rng);
  draws.sort((x, y) => x - y);
  return { a, b, mean, lo: quantileSorted(draws, 0.025), hi: quantileSorted(draws, 0.975) };
}

/** Probability that each arm has the highest true rate (Monte Carlo over Beta(1,1) posteriors). */
export function chanceToBeBest(arms: ArmData[], opts: { draws?: number; seed?: number } = {}): number[] {
  if (arms.length === 0) return [];
  arms.forEach(checkArm);
  if (arms.length === 1) return [1];
  const draws = opts.draws ?? 4000;
  const rng = mulberry32(opts.seed ?? 42);
  const wins = new Array<number>(arms.length).fill(0);
  for (let i = 0; i < draws; i++) {
    let best = -1;
    let bestVal = -Infinity;
    for (let k = 0; k < arms.length; k++) {
      const arm = arms[k]!;
      const v = sampleBeta(1 + arm.conversions, 1 + arm.trials - arm.conversions, rng);
      if (v > bestVal) {
        bestVal = v;
        best = k;
      }
    }
    wins[best]!++;
  }
  return wins.map((w) => w / draws);
}

/** Relative lift of variant over control (variant/control − 1): median, 95% interval, P(lift > 0). */
export function liftInterval(
  control: ArmData,
  variant: ArmData,
  opts: { draws?: number; seed?: number } = {},
): { median: number; lo: number; hi: number; probPositive: number } {
  checkArm(control);
  checkArm(variant);
  const draws = opts.draws ?? 4000;
  const rng = mulberry32(opts.seed ?? 7);
  const lifts: number[] = new Array(draws);
  let positive = 0;
  for (let i = 0; i < draws; i++) {
    const c = sampleBeta(1 + control.conversions, 1 + control.trials - control.conversions, rng);
    const v = sampleBeta(1 + variant.conversions, 1 + variant.trials - variant.conversions, rng);
    const lift = v / c - 1;
    lifts[i] = lift;
    if (lift > 0) positive++;
  }
  lifts.sort((x, y) => x - y);
  return {
    median: quantileSorted(lifts, 0.5),
    lo: quantileSorted(lifts, 0.025),
    hi: quantileSorted(lifts, 0.975),
    probPositive: positive / draws,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Frequentist sample size (reference figure shown next to the Bayesian forecast)
// ---------------------------------------------------------------------------------------------------------------

/** Visitors per arm for a two-sided two-proportion z-test to detect a relative lift. */
export function sampleSizePerArm(p: { baselineRate: number; targetLift: number; alpha?: number; power?: number }): number {
  const alpha = p.alpha ?? 0.05;
  const power = p.power ?? 0.8;
  const p1 = p.baselineRate;
  const p2 = Math.min(p1 * (1 + p.targetLift), 0.9999);
  if (!(p1 > 0 && p1 < 1)) throw new RangeError(`baselineRate must be in (0,1), got ${p1}`);
  if (!(p.targetLift !== 0) || p2 === p1) return Infinity;
  const za = normalQuantile(1 - alpha / 2);
  const zb = normalQuantile(power);
  const pBar = (p1 + p2) / 2;
  const num = za * Math.sqrt(2 * pBar * (1 - pBar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((num * num) / ((p2 - p1) * (p2 - p1)));
}

// ---------------------------------------------------------------------------------------------------------------
// Bayesian time-to-decision forecast
// ---------------------------------------------------------------------------------------------------------------

export interface PlanForecast {
  /** Share of simulated experiments that call a winner on or before the deadline. */
  probDecisionByDeadline: number;
  /** Of the experiments that call any winner (within the horizon), the share that pick the true challenger. */
  probCorrectWinner: number;
  medianDaysToDecision: number | null;
  p90DaysToDecision: number | null;
  /** Cumulative share decided by the end of each simulated day. */
  decisionCurve: { day: number; cumulative: number }[];
  samplePerArmFrequentist: number;
  visitorsPerArmByDeadline: number;
  minDetectableLiftByDeadline: number;
  verdict: 'on-track' | 'tight' | 'unlikely';
  advice: string[];
}

/** Binomial draw: exact for small n, normal approximation for large n. */
function sampleBinomial(n: number, p: number, rng: Rng): number {
  if (n <= 0 || p <= 0) return 0;
  if (p >= 1) return n;
  if (n < 40) {
    let k = 0;
    for (let i = 0; i < n; i++) if (rng() < p) k++;
    return k;
  }
  const mean = n * p;
  const sd = Math.sqrt(n * p * (1 - p));
  const k = Math.round(mean + sd * sampleNormal(rng));
  return Math.min(n, Math.max(0, k));
}

/** Poisson-ish daily traffic around the expected count (normal approx, floored at 0). */
function sampleTraffic(mean: number, rng: Rng): number {
  if (mean <= 0) return 0;
  if (mean < 30) {
    // Knuth
    const l = Math.exp(-mean);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rng();
    } while (p > l);
    return k - 1;
  }
  return Math.max(0, Math.round(mean + Math.sqrt(mean) * sampleNormal(rng)));
}

/** Fast P(best) per arm. 2 arms: normal approximation of Beta posteriors; more: small MC on normal approx. */
function fastChanceToBeBest(conv: number[], trials: number[], rng: Rng, draws: number): number[] {
  const k = conv.length;
  const mean = new Array<number>(k);
  const sd = new Array<number>(k);
  for (let i = 0; i < k; i++) {
    const a = 1 + conv[i]!;
    const b = 1 + trials[i]! - conv[i]!;
    const s = a + b;
    mean[i] = a / s;
    sd[i] = Math.sqrt((a * b) / (s * s * (s + 1)));
  }
  if (k === 2) {
    const z = (mean[1]! - mean[0]!) / Math.sqrt(sd[0]! * sd[0]! + sd[1]! * sd[1]!);
    const p1 = normalCdf(z);
    return [1 - p1, p1];
  }
  const wins = new Array<number>(k).fill(0);
  for (let d = 0; d < draws; d++) {
    let best = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < k; i++) {
      const v = mean[i]! + sd[i]! * sampleNormal(rng);
      if (v > bestVal) {
        bestVal = v;
        best = i;
      }
    }
    wins[best]!++;
  }
  return wins.map((w) => w / draws);
}

/**
 * Upper bound on the leading arm's chance to be best: P(best) ≤ min over rivals of P(leader > rival).
 * Uses the same normal approximation as fastChanceToBeBest. Lets the forecast skip the Monte Carlo on days
 * where no arm can possibly reach the threshold (most days for 3+ arms).
 */
function leaderUpperBound(conv: number[], trials: number[]): number {
  const k = conv.length;
  let leader = 0;
  let leaderMean = -Infinity;
  const mean = new Array<number>(k);
  const v = new Array<number>(k);
  for (let i = 0; i < k; i++) {
    const a = 1 + conv[i]!;
    const b = 1 + trials[i]! - conv[i]!;
    const s = a + b;
    mean[i] = a / s;
    v[i] = (a * b) / (s * s * (s + 1));
    if (mean[i]! > leaderMean) {
      leaderMean = mean[i]!;
      leader = i;
    }
  }
  let bound = 1;
  for (let j = 0; j < k; j++) {
    if (j === leader) continue;
    bound = Math.min(bound, normalCdf((mean[leader]! - mean[j]!) / Math.sqrt(v[leader]! + v[j]!)));
  }
  return bound;
}

function sanitize(inputs: PlanInputs): PlanInputs {
  const num = (v: number, lo: number, hi: number, fallback: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
  return {
    name: inputs.name,
    baselineRate: num(inputs.baselineRate, 1e-4, 0.99, 0.05),
    dailyVisitors: num(inputs.dailyVisitors, 0, 1e8, 0),
    arms: Math.round(num(inputs.arms, 2, 5, 2)),
    targetLift: num(inputs.targetLift, 0.001, 10, 0.1),
    deadlineDays: num(inputs.deadlineDays, 0.25, 365, 4),
    threshold: num(inputs.threshold, 0.5, 0.999, 0.95),
  };
}

function pct(x: number, digits = 0): string {
  return `${(x * 100).toFixed(digits)}%`;
}

function fmtInt(x: number): string {
  if (!Number.isFinite(x)) return '∞';
  return Math.round(x).toLocaleString('en-US');
}

/** Smallest relative lift detectable (80% power, α=0.05) with `visitorsPerArm` visitors per arm. */
export function minDetectableLift(baselineRate: number, visitorsPerArm: number): number {
  const MAX = 10;
  if (!(visitorsPerArm > 0)) return Infinity;
  if (sampleSizePerArm({ baselineRate, targetLift: MAX }) > visitorsPerArm) return Infinity;
  let lo = 0;
  let hi = MAX;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (sampleSizePerArm({ baselineRate, targetLift: mid }) <= visitorsPerArm) hi = mid;
    else lo = mid;
  }
  return hi;
}

export function forecastPlan(rawInputs: PlanInputs, opts: { runs?: number; seed?: number; horizonDays?: number } = {}): PlanForecast {
  const inputs = sanitize(rawInputs);
  const runs = Math.max(1, Math.round(opts.runs ?? 300));
  const horizon = Math.max(1, Math.min(60, Math.ceil(opts.horizonDays ?? Math.max(inputs.deadlineDays * 3, 14))));
  const rng = mulberry32(opts.seed ?? 20261126);
  const k = inputs.arms;
  const rates = new Array<number>(k).fill(inputs.baselineRate);
  rates[1] = Math.min(0.9999, inputs.baselineRate * (1 + inputs.targetLift));
  const perArmDaily = inputs.dailyVisitors / k;
  const mcDraws = 160; // ≤256 per spec; only used for 3+ arms

  const decidedOn = new Array<number>(horizon + 1).fill(0); // index = day
  const decisionDays: number[] = [];
  let decidedAny = 0;
  let correct = 0;

  const conv = new Array<number>(k);
  const trials = new Array<number>(k);
  for (let r = 0; r < runs; r++) {
    conv.fill(0);
    trials.fill(0);
    let decidedDay = Infinity;
    for (let day = 1; day <= horizon; day++) {
      for (let i = 0; i < k; i++) {
        const n = sampleTraffic(perArmDaily, rng);
        trials[i]! += n;
        conv[i]! += sampleBinomial(n, rates[i]!, rng);
      }
      if (trials.some((t) => t === 0)) continue;
      if (k > 2 && leaderUpperBound(conv, trials) < inputs.threshold) continue;
      const ptb = fastChanceToBeBest(conv, trials, rng, mcDraws);
      let winner = -1;
      for (let i = 0; i < k; i++) if (ptb[i]! >= inputs.threshold) winner = i;
      if (winner >= 0) {
        decidedDay = day;
        decidedAny++;
        if (winner === 1) correct++;
        decidedOn[day]!++;
        break;
      }
    }
    decisionDays.push(decidedDay);
  }

  const decisionCurve: { day: number; cumulative: number }[] = [];
  let cum = 0;
  for (let day = 1; day <= horizon; day++) {
    cum += decidedOn[day]!;
    decisionCurve.push({ day, cumulative: cum / runs });
  }
  const byDeadline = decisionDays.filter((d) => d <= inputs.deadlineDays).length / runs;
  decisionDays.sort((a, b) => a - b);
  const q = (p: number) => {
    const v = decisionDays[Math.min(decisionDays.length - 1, Math.floor((decisionDays.length - 1) * p))]!;
    return Number.isFinite(v) ? v : null;
  };

  const visitorsPerArmByDeadline = perArmDaily * inputs.deadlineDays;
  const samplePerArmFrequentist = sampleSizePerArm({ baselineRate: inputs.baselineRate, targetLift: inputs.targetLift });
  const minDetectableLiftByDeadline = minDetectableLift(inputs.baselineRate, visitorsPerArmByDeadline);
  const verdict: PlanForecast['verdict'] = byDeadline >= 0.8 ? 'on-track' : byDeadline >= 0.5 ? 'tight' : 'unlikely';

  const forecast: PlanForecast = {
    probDecisionByDeadline: byDeadline,
    probCorrectWinner: decidedAny > 0 ? correct / decidedAny : 0,
    medianDaysToDecision: q(0.5),
    p90DaysToDecision: q(0.9),
    decisionCurve,
    samplePerArmFrequentist,
    visitorsPerArmByDeadline,
    minDetectableLiftByDeadline,
    verdict,
    advice: [],
  };
  forecast.advice = buildAdvice(inputs, forecast);
  return forecast;
}

function buildAdvice(inputs: PlanInputs, f: PlanForecast): string[] {
  const advice: string[] = [];
  const days = inputs.deadlineDays;
  const daysLabel = `${days} day${days === 1 ? '' : 's'}`;

  if (inputs.dailyVisitors <= 0) {
    return ['Add your expected daily visitors: without traffic no test can reach a decision.', 'If you have no audience yet, simulated traffic is fine for a dry run of your instrumentation.'];
  }

  if (f.verdict === 'on-track') {
    advice.push(
      `You're on track: ${pct(f.probDecisionByDeadline)} of simulated runs call a winner within ${daysLabel}` +
        (f.medianDaysToDecision !== null ? `, typically by day ${f.medianDaysToDecision}.` : '.'),
    );
  } else {
    const mde = Number.isFinite(f.minDetectableLiftByDeadline) ? `+${pct(f.minDetectableLiftByDeadline)}` : 'no realistic lift';
    advice.push(
      `With ${fmtInt(f.visitorsPerArmByDeadline)} visitors per arm by day ${days}, you can reliably detect ${mde}; your target is +${pct(inputs.targetLift)}.`,
    );
  }

  if (f.probCorrectWinner > 0 && f.probCorrectWinner < 0.9) {
    advice.push(`Only ${pct(f.probCorrectWinner)} of decided runs picked the true winner: wait for more data or raise the threshold before shipping.`);
  }

  if (f.verdict !== 'on-track') {
    const perArmDaily = inputs.dailyVisitors / inputs.arms;
    const daysNeeded = Math.ceil(f.samplePerArmFrequentist / perArmDaily);
    if (Number.isFinite(daysNeeded)) {
      advice.push(`At ${fmtInt(inputs.dailyVisitors)} visitors a day, reaching ${fmtInt(f.samplePerArmFrequentist)} per arm takes about ${fmtInt(daysNeeded)} days.`);
    }
    if (inputs.baselineRate < 0.15) {
      const early = sampleSizePerArm({ baselineRate: 0.3, targetLift: inputs.targetLift });
      advice.push(
        `Your baseline is ${pct(inputs.baselineRate, 1)}. A metric that fires earlier in a visit (a click at ~30%) needs ${fmtInt(early)} per arm instead of ${fmtInt(f.samplePerArmFrequentist)}.`,
      );
    }
    if (inputs.arms > 2) {
      const twoArm = minDetectableLift(inputs.baselineRate, (inputs.dailyVisitors / 2) * days);
      advice.push(`Testing 2 arms instead of ${inputs.arms} gives each arm more traffic and lowers the detectable lift to +${pct(twoArm)}.`);
    }
    if (inputs.threshold > 0.9) {
      advice.push(`A ${pct(0.9)} decision threshold instead of ${pct(inputs.threshold)} decides sooner, at the cost of more wrong calls.`);
    }
  } else if (inputs.arms === 2 && f.probDecisionByDeadline > 0.95) {
    advice.push('You have room to spare: consider adding a third arm or targeting a smaller lift.');
  }

  return advice.slice(0, 4);
}
