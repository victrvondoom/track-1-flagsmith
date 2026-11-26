
## stats (agent A)
- Built `packages/stats/src/index.ts` to the task-plan interface: `mulberry32`, `betaPosterior`, `chanceToBeBest`,
  `liftInterval`, `sampleSizePerArm`, `forecastPlan`, `PlanForecast`. Extra exports: `minDetectableLift`,
  `normalCdf`, `normalQuantile`, `sampleNormal`, `sampleGamma` (Marsaglia-Tsang), `sampleBeta`, `Rng`, `ArmData`.
- `forecastPlan` simulates 300 runs (control = baseline, arm 1 = baseline×(1+lift), other arms = control) and checks
  once a day. 2 arms use a normal approximation of the Beta posteriors; 3+ arms use a 160-draw MC, skipped on days
  where the leader's lowest pairwise win probability (an upper bound on P(best)) is already below the threshold.
  Inputs are sanitised (clamped) instead of throwing. Default seed 20261126, so results are deterministic.
- Timing (tsx, node 22): 2 arms 7 ms, 3 arms 20 ms, 5 arms 13 ms for SAMPLE_PLAN_INPUTS.
- SAMPLE_PLAN_INPUTS (4.2%, +15%, 1200/day, 4 days) forecasts verdict `unlikely` (40% decide by deadline). Useful
  for the sample variant: the example teaches that this test can't finish by Sunday, and the advice suggests an
  earlier-firing metric.
- Tests: 25 vitest tests passing (textbook sample sizes 3841 / 8158, determinism, P(best)≈1/k, big effect→~1, lift
  interval, edge cases, perf budget for 2 and 3 arms). Typecheck clean.
- Scaffold fix: `packages/stats/package.json` was missing `"@splitlab/experiment": "workspace:*"`; added it and ran
  `pnpm install --offline` (workspace link only, no new external packages). Other packages that import the
  contract need the same dependency declared.
