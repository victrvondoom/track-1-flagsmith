import { describe, expect, it } from 'vitest';
import { SAMPLE_PLAN_INPUTS, type PlanInputs } from '@splitlab/experiment';
import {
  betaPosterior,
  chanceToBeBest,
  forecastPlan,
  liftInterval,
  minDetectableLift,
  mulberry32,
  normalCdf,
  normalQuantile,
  sampleBeta,
  sampleGamma,
  sampleSizePerArm,
} from './index';

describe('random numbers', () => {
  it('mulberry32 is deterministic per seed and in [0,1)', () => {
    const a = mulberry32(1);
    const b = mulberry32(1);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(mulberry32(2)()).not.toEqual(mulberry32(1)());
  });

  it('gamma and beta samples have the right means', () => {
    const rng = mulberry32(9);
    const n = 20000;
    let g = 0;
    let gSmall = 0;
    let beta = 0;
    for (let i = 0; i < n; i++) {
      g += sampleGamma(3, rng);
      gSmall += sampleGamma(0.5, rng);
      beta += sampleBeta(2, 8, rng);
    }
    expect(g / n).toBeCloseTo(3, 1);
    expect(gSmall / n).toBeCloseTo(0.5, 1);
    expect(beta / n).toBeCloseTo(0.2, 2);
  });

  it('rejects non-positive gamma shape', () => {
    expect(() => sampleGamma(0, mulberry32(1))).toThrow(RangeError);
  });
});

describe('normal helpers', () => {
  it('cdf and quantile agree with known values', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 4);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    expect(normalQuantile(0.8)).toBeCloseTo(0.841621, 5);
    expect(normalQuantile(0.001)).toBeCloseTo(-3.090232, 4);
    expect(() => normalQuantile(1)).toThrow(RangeError);
  });
});

describe('betaPosterior', () => {
  it('computes mean and a sensible 95% interval', () => {
    const p = betaPosterior(50, 1000);
    expect(p.a).toBe(51);
    expect(p.b).toBe(951);
    expect(p.mean).toBeCloseTo(51 / 1002, 8);
    // Exact Beta(51,951) 2.5%/97.5% quantiles ≈ 0.0381 / 0.0660
    expect(p.lo).toBeCloseTo(0.0381, 2);
    expect(p.hi).toBeCloseTo(0.066, 2);
    expect(p.lo).toBeLessThan(p.mean);
    expect(p.hi).toBeGreaterThan(p.mean);
  });

  it('is deterministic and validates input', () => {
    expect(betaPosterior(3, 10)).toEqual(betaPosterior(3, 10));
    expect(() => betaPosterior(11, 10)).toThrow(RangeError);
    expect(() => betaPosterior(-1, 10)).toThrow(RangeError);
  });
});

describe('chanceToBeBest', () => {
  it('identical arms ≈ 1/k', () => {
    for (const k of [2, 3, 4]) {
      const arms = Array.from({ length: k }, () => ({ conversions: 100, trials: 2000 }));
      const p = chanceToBeBest(arms, { draws: 20000, seed: 3 });
      expect(p.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 9);
      for (const x of p) expect(x).toBeCloseTo(1 / k, 1);
    }
  });

  it('a big effect gives the better arm ~1', () => {
    const p = chanceToBeBest([
      { conversions: 50, trials: 1000 },
      { conversions: 120, trials: 1000 },
    ]);
    expect(p[1]).toBeGreaterThan(0.999);
  });

  it('handles edge cases', () => {
    expect(chanceToBeBest([])).toEqual([]);
    expect(chanceToBeBest([{ conversions: 1, trials: 2 }])).toEqual([1]);
    const empty = chanceToBeBest([
      { conversions: 0, trials: 0 },
      { conversions: 0, trials: 0 },
    ], { draws: 20000 });
    expect(empty[0]).toBeCloseTo(0.5, 1);
  });

  it('is deterministic per seed', () => {
    const arms = [
      { conversions: 40, trials: 900 },
      { conversions: 52, trials: 910 },
    ];
    expect(chanceToBeBest(arms, { seed: 11 })).toEqual(chanceToBeBest(arms, { seed: 11 }));
  });
});

describe('liftInterval', () => {
  it('centres on the observed relative lift', () => {
    const l = liftInterval({ conversions: 100, trials: 2000 }, { conversions: 120, trials: 2000 }, { draws: 20000 });
    expect(l.median).toBeCloseTo(0.2, 1);
    expect(l.lo).toBeLessThan(l.median);
    expect(l.hi).toBeGreaterThan(l.median);
    expect(l.probPositive).toBeGreaterThan(0.85);
    expect(l.probPositive).toBeLessThan(0.99);
  });

  it('no difference → probPositive ≈ 0.5 and interval spans zero', () => {
    const l = liftInterval({ conversions: 100, trials: 2000 }, { conversions: 100, trials: 2000 }, { draws: 20000 });
    expect(l.probPositive).toBeCloseTo(0.5, 1);
    expect(l.lo).toBeLessThan(0);
    expect(l.hi).toBeGreaterThan(0);
  });
});

describe('sampleSizePerArm', () => {
  it('matches the textbook two-proportion value', () => {
    // 10% → 12% (20% relative), α=0.05 two-sided, 80% power → 3841 per arm (Fleiss without continuity correction)
    expect(sampleSizePerArm({ baselineRate: 0.1, targetLift: 0.2 })).toBe(3841);
    // 5% → 6%: 8158 per arm
    expect(sampleSizePerArm({ baselineRate: 0.05, targetLift: 0.2 })).toBe(8158);
  });

  it('grows with power and shrinks with lift', () => {
    const base = sampleSizePerArm({ baselineRate: 0.1, targetLift: 0.2 });
    expect(sampleSizePerArm({ baselineRate: 0.1, targetLift: 0.2, power: 0.9 })).toBeGreaterThan(base);
    expect(sampleSizePerArm({ baselineRate: 0.1, targetLift: 0.4 })).toBeLessThan(base);
    expect(sampleSizePerArm({ baselineRate: 0.1, targetLift: 0 })).toBe(Infinity);
    expect(() => sampleSizePerArm({ baselineRate: 0, targetLift: 0.2 })).toThrow(RangeError);
  });

  it('minDetectableLift inverts it', () => {
    const n = sampleSizePerArm({ baselineRate: 0.1, targetLift: 0.2 });
    expect(minDetectableLift(0.1, n)).toBeCloseTo(0.2, 2);
    expect(minDetectableLift(0.1, 0)).toBe(Infinity);
  });
});

describe('forecastPlan', () => {
  it('is deterministic for a seed', () => {
    expect(forecastPlan(SAMPLE_PLAN_INPUTS, { seed: 5 })).toEqual(forecastPlan(SAMPLE_PLAN_INPUTS, { seed: 5 }));
  });

  it('returns a well-formed forecast', () => {
    const f = forecastPlan(SAMPLE_PLAN_INPUTS);
    expect(f.probDecisionByDeadline).toBeGreaterThanOrEqual(0);
    expect(f.probDecisionByDeadline).toBeLessThanOrEqual(1);
    expect(f.decisionCurve.length).toBe(14);
    for (let i = 1; i < f.decisionCurve.length; i++) {
      expect(f.decisionCurve[i]!.cumulative).toBeGreaterThanOrEqual(f.decisionCurve[i - 1]!.cumulative);
    }
    expect(f.visitorsPerArmByDeadline).toBe(2400);
    expect(f.advice.length).toBeGreaterThanOrEqual(1);
    expect(f.advice.length).toBeLessThanOrEqual(4);
    expect(['on-track', 'tight', 'unlikely']).toContain(f.verdict);
  });

  it('the sample example (4.2%, +15%, 1200/day, 4 days) is unlikely to decide in time', () => {
    const f = forecastPlan(SAMPLE_PLAN_INPUTS);
    expect(f.verdict).toBe('unlikely');
    expect(f.minDetectableLiftByDeadline).toBeGreaterThan(SAMPLE_PLAN_INPUTS.targetLift);
    expect(f.advice.join(' ')).toMatch(/earlier/);
  });

  it('a huge effect with lots of traffic is on track and picks the right arm', () => {
    const inputs: PlanInputs = { ...SAMPLE_PLAN_INPUTS, baselineRate: 0.3, targetLift: 0.3, dailyVisitors: 20000 };
    const f = forecastPlan(inputs);
    expect(f.verdict).toBe('on-track');
    expect(f.probDecisionByDeadline).toBeGreaterThan(0.95);
    expect(f.probCorrectWinner).toBeGreaterThan(0.95);
    expect(f.medianDaysToDecision).not.toBeNull();
    expect(f.medianDaysToDecision!).toBeLessThanOrEqual(2);
  });

  it('more traffic decides sooner', () => {
    const slow = forecastPlan({ ...SAMPLE_PLAN_INPUTS, baselineRate: 0.1, targetLift: 0.2, dailyVisitors: 2000 });
    const fast = forecastPlan({ ...SAMPLE_PLAN_INPUTS, baselineRate: 0.1, targetLift: 0.2, dailyVisitors: 20000 });
    expect(fast.probDecisionByDeadline).toBeGreaterThan(slow.probDecisionByDeadline);
  });

  it('works for 3+ arms and mentions fewer arms when struggling', () => {
    const f = forecastPlan({ ...SAMPLE_PLAN_INPUTS, arms: 3 });
    expect(f.verdict).not.toBe('on-track');
    expect(f.advice.join(' ')).toMatch(/2 arms/);
    const easy = forecastPlan({ ...SAMPLE_PLAN_INPUTS, arms: 3, baselineRate: 0.3, targetLift: 0.5, dailyVisitors: 30000 });
    expect(easy.probCorrectWinner).toBeGreaterThan(0.9);
  });

  it('zero traffic never decides and explains why', () => {
    const f = forecastPlan({ ...SAMPLE_PLAN_INPUTS, dailyVisitors: 0 });
    expect(f.probDecisionByDeadline).toBe(0);
    expect(f.medianDaysToDecision).toBeNull();
    expect(f.advice[0]).toMatch(/daily visitors/);
  });

  it('sanitises garbage inputs instead of throwing', () => {
    const f = forecastPlan({ ...SAMPLE_PLAN_INPUTS, baselineRate: Number.NaN, arms: 99, threshold: 2, deadlineDays: -3 });
    expect(Number.isFinite(f.probDecisionByDeadline)).toBe(true);
  });

  it('stays within the browser performance budget', () => {
    forecastPlan(SAMPLE_PLAN_INPUTS); // warm up the JIT
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      forecastPlan(SAMPLE_PLAN_INPUTS, { seed: i });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    // Target is < 40 ms; 120 ms tolerance for slow CI machines.
    expect(times[2]!).toBeLessThan(120);
  });

  it('stays within budget for 3 arms too', () => {
    const inputs = { ...SAMPLE_PLAN_INPUTS, arms: 3 };
    forecastPlan(inputs);
    const t0 = performance.now();
    forecastPlan(inputs, { seed: 99 });
    expect(performance.now() - t0).toBeLessThan(120);
  });
});
