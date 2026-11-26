# Task plan — parallel build (Phase B)

Rules for every agent:
- Own ONLY your directory. Never edit `packages/experiment` (propose contract changes in `.agent/findings.md`).
- Never run `pnpm add/install` (all deps are installed). Need a dep? Say so in findings and stop that sub-part.
- Never commit/push. Never stop the docker Flagsmith stack. Use only your assigned ports.
- Append concise findings (what you built, public API, how verified, open issues) to `.agent/findings.md`
  under a `## <your area>` heading.

## Interfaces each agent codes against

### @splitlab/stats  (packages/stats/src/index.ts) — agent A
```ts
export function mulberry32(seed: number): () => number;
export function betaPosterior(conversions: number, trials: number, prior?: { a: number; b: number }):
  { a: number; b: number; mean: number; lo: number; hi: number }; // 95% equal-tailed
export function chanceToBeBest(arms: { conversions: number; trials: number }[], opts?: { draws?: number; seed?: number }): number[];
export function liftInterval(control: { conversions: number; trials: number }, variant: { conversions: number; trials: number },
  opts?: { draws?: number; seed?: number }): { median: number; lo: number; hi: number; probPositive: number };
export function sampleSizePerArm(p: { baselineRate: number; targetLift: number; alpha?: number; power?: number }): number;
export interface PlanForecast {
  probDecisionByDeadline: number; probCorrectWinner: number; medianDaysToDecision: number | null;
  p90DaysToDecision: number | null; decisionCurve: { day: number; cumulative: number }[];
  samplePerArmFrequentist: number; visitorsPerArmByDeadline: number; minDetectableLiftByDeadline: number;
  verdict: 'on-track' | 'tight' | 'unlikely'; advice: string[];
}
export function forecastPlan(inputs: PlanInputs, opts?: { runs?: number; seed?: number; horizonDays?: number }): PlanForecast;
```
`forecastPlan` must be deterministic for a seed and run < 40 ms for default inputs (it runs in the browser on input change).

### @splitlab/flagsmith-admin — agent B
```ts
export class FlagsmithAdmin { constructor(o: { apiUrl: string; token: string; scheme?: 'Token' | 'Api-Key' }); /* typed methods */ }
export function adminFromEnv(env?: NodeJS.ProcessEnv): FlagsmithAdmin | null;
export async function findExperiment(admin: FlagsmithAdmin, envKey: string): Promise<ExperimentDetail | null>;
export async function getSnapshot(admin: FlagsmithAdmin, slot: EnvSlot, envKey: string, dashboardUrl?: string): Promise<ExperimentSnapshot>;
export async function refreshResults(admin, envKey, experimentId): Promise<{ ok: boolean; retryAfterMs?: number; message?: string }>;
export async function shipWinner(admin, envKey, experimentId, variantValue: VariantValue): Promise<ExperimentDetail>;
export async function provision(o: ProvisionOptions): Promise<ProvisionReport>; // CLI: pnpm provision
```

### @splitlab/swarm — agent C
```ts
export interface PersonaSpec { key: string; name: string; tagline: string; weight: number; traits: { expertise: number;
  patienceSec: number; intent: number; readingWpm: number; typingCps: number; blankPageAversion: number;
  guidanceAffinity: number; trustInDefaults: number; exportPropensity: number } }
export const PERSONAS: PersonaSpec[];
export interface SwarmController { start(cfg: SwarmRunConfig, onEvent?: (e: AgentEvent) => void): Promise<string /*runId*/>;
  stop(): Promise<void>; status(): SwarmStatus; subscribe(fn: (e: AgentEvent) => void): () => void; }
export function createSwarm(): SwarmController;
```
CLI: `pnpm swarm --url http://localhost:3000 --agents 200 --concurrency 6 --time-scale 0.05`.

### apps/server HTTP API — agent D (port 3000 prod/dev; agent D tests on 3100)
- `GET /api/config` → RuntimeConfig
- `GET /api/experiment?slot=main|swarm` → ExperimentSnapshot (cached ~10 s)
- `POST /api/experiment/refresh?slot=` → `{ ok, retryAfterMs?, message? }` (lab key)
- `POST /api/experiment/ship` `{ slot, variant, confirm: "SHIP <variant>" }` → snapshot (lab key)
- `GET /api/swarm/personas` → PersonaSpec[]; `GET /api/swarm/status` → SwarmStatus
- `POST /api/swarm/start` SwarmRunConfig partial (lab key); `POST /api/swarm/stop` (lab key)
- `GET /api/swarm/stream` → SSE: `event: agent` data AgentEvent; `event: status` data SwarmStatus (≤1/s)
- `POST /api/plans` PlanInputs → SavedPlan; `GET /api/plans/:id` → SavedPlan (JSONL under `data/`)
- `GET /api/health`. Serves `apps/web/dist` with SPA fallback. Lab key header: `x-lab-key`.

### apps/web — agent E (dev port 5174 for its own testing; vite proxies /api → http://localhost:3000)
Routes: `/` planner (experiment), `/lab` live results + swarm, `/p/:id` shared plan.
