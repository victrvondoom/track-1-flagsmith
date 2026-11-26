# Decisions (shared state for all agents — read before working)

## Product
**Splitlab** — an experiment planner for people running A/B tests on a deadline (the hackathon has 4 days of data).
You enter baseline rate, daily traffic, number of arms, the lift you hope to detect and a deadline; Splitlab
simulates Flagsmith-style Bayesian decisions and tells you the odds you'll have a winner by the deadline, plus
the exact Flagsmith CLI/API commands to set the test up. Real tool, real audience (≈6k hackathon participants).

## The one experiment (Track 1)
- Flag `planner_first_screen` (multivariate, string). Control value `blank`; variations `sample` (key `sample_data`),
  `guided` (key `guided_setup`). Split 34 / 33 / 33, rollout 100%.
- Hypothesis: showing first-time visitors a pre-filled worked example instead of a blank planner increases the
  share who create their first plan by ≥20% during the hackathon window, because it removes blank-page friction and
  teaches the inputs. A 3-question guided setup is a second challenger.
- Metrics (events sent by the web app through `@flagsmith/flagsmith` 12.6 `trackEvent`):
  - primary `plan_created` — occurrence, up
  - guardrail `plan_customized` — occurrence, up (a created plan whose inputs differ from the sample example:
    catches "sample data only inflated empty clicks")
  - depth `plan_exported` — count, up (copy CLI commands / copy share link)
- Exposure: `useExperiment('planner_first_screen')` in the component that renders the first screen.
- Identity: anonymous visitor id `v_<uuid>` in localStorage; swarm agents pass `?sl_agent=<id>&sl_persona=<key>`
  and get identity `swarm_<id>` with traits `traffic_source=swarm`, `persona=<key>`. Humans: `traffic_source=human`.
- Optional second Flagsmith environment for swarm traffic (`FLAGSMITH_SWARM_ENVIRONMENT_KEY`): if set, swarm
  visitors use it so human results stay uncontaminated. Lab shows both.

## Swarm (inherited "multi-agent swarm" methodology from the user's DIBS project — zip not received)
Playwright persona agents load the real app, perceive the DOM via `data-sl-*` attributes (perception contract in
`packages/experiment`), decide with a variant-blind utility model, act through real clicks/typing, and the real
app sends real events to Flagsmith. Perception code must never read the variant. Telemetry may read
`document.documentElement.dataset.slVariant` only after the agent's session ends (for persona breakdowns).

## Architecture (pnpm monorepo)
- `packages/experiment` contract: flag, variants, events, metrics, perception attributes, API + telemetry types.
- `packages/stats` pure TS stats (Beta posterior, P(best), lift intervals, sample size, time-to-decision sim).
- `packages/flagsmith-admin` typed Admin REST client + idempotent provisioning (`pnpm provision`).
- `packages/swarm` persona agents + orchestrator + CLI.
- `apps/server` Fastify: `/api/config` (runtime config → no build-time keys), results proxy (admin key stays
  server-side), refresh (Flagsmith allows once / 5 min), ship-the-winner (`POST .../complete/` with
  rollout_decision), swarm control + SSE, plan share links. Mutating lab endpoints require `x-lab-key` ==
  `LAB_ADMIN_KEY`; disabled when unset.
- `apps/web` React 19 + Vite 8 + Tailwind 4 + motion: `/` planner (the experiment), `/lab` live results + swarm,
  `/p/:id` shared plan.

## Verified facts (local self-hosted Flagsmith in docker, infra/docker-compose.flagsmith.yml)
- Endpoints (env-scoped, `api/v1/environments/<env key>/`): `experiment-metrics/`, `experiments/`,
  `experiments/<id>/start|pause|complete|results|results/refresh|exposures|exposures/refresh|rollout`,
  `warehouse-connections/` (types: flagsmith, snowflake, clickhouse, databricks, postgres). SDK events → `POST api/v1/events/`.
- Results shape: `{feature, variants:[{variant, evaluations, conversions, conversion_rate}], statistics:{p_value,
  significant, chance_to_win:{[variant]:number}, lift, winner, recommendation, sample_size_warning}}`.
- complete body: `{rollout_decision: control|variant|disable, rollout_variant?: <mv option id>}`.
- Local admin creds: `infra/.local/flagsmith.env` (git-ignored). Auth header `Authorization: Token <key>`
  locally; Cloud uses `Authorization: Api-Key <org api key>`.
- JS SDK: `init({environmentID, api, enableEvents:true, eventProcessorConfig:{eventsApiUrl}})`, `identify(id, traits)`,
  `getExperimentFlag`, `trackEvent(name,{value,metadata})`, `flushEvents()`, React `useExperiment`.
