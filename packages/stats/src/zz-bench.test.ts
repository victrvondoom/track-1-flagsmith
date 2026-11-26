import { it } from 'vitest';
import { SAMPLE_PLAN_INPUTS } from '@splitlab/experiment';
import { forecastPlan } from '/home/user/track-1-flagsmith/packages/stats/src/index';
it('bench', () => {
  forecastPlan(SAMPLE_PLAN_INPUTS);
  for (const arms of [2, 3]) { const t = performance.now(); const f = forecastPlan({ ...SAMPLE_PLAN_INPUTS, arms }); console.log('arms', arms, (performance.now() - t).toFixed(1), 'ms', f.verdict, f.probDecisionByDeadline, f.advice); }
});
