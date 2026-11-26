/**
 * The Splitlab experiment contract. Every module (web app, server, provisioning, swarm) imports these values,
 * so the flag key, variation keys, event names and metric definitions cannot drift apart.
 *
 * Flagsmith joins exposures and conversions per identity and matches events to metrics by exact,
 * case-sensitive name, so any mismatch here would silently record nothing.
 */

export const FLAG_KEY = 'planner_first_screen' as const;

export type VariantValue = 'blank' | 'sample' | 'guided';

export interface VariantSpec {
  /** Value served by Flagsmith (`feature_state_value`). */
  value: VariantValue;
  /** Variation key ("label") Flagsmith attributes exposures to. `control` is reserved for the flag's own value. */
  key: string;
  /** Allocation inside the rollout. Control takes whatever the variations don't. */
  weight: number;
  label: string;
  summary: string;
}

export const CONTROL: VariantSpec = {
  value: 'blank',
  key: 'control',
  weight: 34,
  label: 'Blank planner',
  summary: 'The planner opens empty. Visitors type their own baseline, traffic and target lift.',
};

export const VARIATIONS: readonly VariantSpec[] = [
  {
    value: 'sample',
    key: 'sample_data',
    weight: 33,
    label: 'Sample plan',
    summary: 'The planner opens pre-filled with a worked example and its live verdict. Visitors edit what differs.',
  },
  {
    value: 'guided',
    key: 'guided_setup',
    weight: 33,
    label: 'Guided setup',
    summary: 'Three plain-language questions derive the inputs, then the planner shows the result.',
  },
];

export const ALL_VARIANTS: readonly VariantSpec[] = [CONTROL, ...VARIATIONS];

export function variantByValue(value: unknown): VariantSpec | undefined {
  return ALL_VARIANTS.find((v) => v.value === value);
}

export function variantByKey(key: unknown): VariantSpec | undefined {
  return ALL_VARIANTS.find((v) => v.key === key || v.value === key);
}

export const EXPERIMENT_NAME = 'Planner first screen: blank vs sample vs guided';

export const HYPOTHESIS =
  'Showing first-time visitors a pre-filled worked example instead of a blank planner will increase the share ' +
  'who create their first plan by at least 20% during the hackathon (Nov 26-29), because a worked example removes ' +
  'blank-page friction and teaches what each input means. A three-question guided setup is tested as a second ' +
  'challenger. Guardrail: the share of created plans customised away from the example must not fall.';

export const EVENTS = {
  /** Primary conversion: the visitor created a plan (any variant). value = seconds since the screen rendered. */
  planCreated: 'plan_created',
  /** Guardrail: a created plan whose inputs differ from the sample example. */
  planCustomized: 'plan_customized',
  /** Depth: the visitor copied the Flagsmith setup commands or the share link. */
  planExported: 'plan_exported',
} as const;

export type EventName = (typeof EVENTS)[keyof typeof EVENTS];

export type Aggregation = 'occurrence' | 'count' | 'sum' | 'mean';
export type Direction = 'up' | 'down' | 'neutral';
export type ExpectedDirection = 'increase' | 'decrease' | 'should_not_increase' | 'should_not_decrease';

export interface MetricSpec {
  name: string;
  description: string;
  event: EventName;
  aggregation: Aggregation;
  direction: Direction;
  expectedDirection: ExpectedDirection;
  role: 'primary' | 'guardrail' | 'secondary';
}

export const METRICS: readonly MetricSpec[] = [
  {
    name: 'Plan created',
    description: 'Share of exposed visitors who create at least one plan.',
    event: EVENTS.planCreated,
    aggregation: 'occurrence',
    direction: 'up',
    expectedDirection: 'increase',
    role: 'primary',
  },
  {
    name: 'Customised plan created',
    description: 'Share of exposed visitors who create a plan that differs from the sample example.',
    event: EVENTS.planCustomized,
    aggregation: 'occurrence',
    direction: 'up',
    expectedDirection: 'should_not_decrease',
    role: 'guardrail',
  },
  {
    name: 'Plans exported',
    description: 'Times a visitor copied the Flagsmith setup commands or the share link.',
    event: EVENTS.planExported,
    aggregation: 'count',
    direction: 'up',
    expectedDirection: 'increase',
    role: 'secondary',
  },
];

/** The worked example the `sample` variant opens with. `plan_customized` compares against these. */
export const SAMPLE_PLAN_INPUTS: PlanInputs = {
  name: 'Checkout button copy',
  baselineRate: 0.042,
  dailyVisitors: 1200,
  arms: 2,
  targetLift: 0.15,
  deadlineDays: 4,
  threshold: 0.95,
};

export interface PlanInputs {
  name: string;
  /** Baseline conversion rate of the control, 0..1. */
  baselineRate: number;
  /** Visitors entering the test per day, across all arms. */
  dailyVisitors: number;
  /** Number of arms including control (2..5). */
  arms: number;
  /** Relative lift to detect, e.g. 0.15 = +15%. */
  targetLift: number;
  /** Days until a decision is needed. */
  deadlineDays: number;
  /** Chance-to-win needed to call a winner, e.g. 0.95. */
  threshold: number;
}

export function isCustomized(inputs: PlanInputs, reference: PlanInputs = SAMPLE_PLAN_INPUTS): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-6);
  return !(
    near(inputs.baselineRate, reference.baselineRate) &&
    near(inputs.dailyVisitors, reference.dailyVisitors) &&
    inputs.arms === reference.arms &&
    near(inputs.targetLift, reference.targetLift) &&
    near(inputs.deadlineDays, reference.deadlineDays) &&
    near(inputs.threshold, reference.threshold)
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------------------------------------------

export const SWARM_QUERY = { agent: 'sl_agent', persona: 'sl_persona', run: 'sl_run' } as const;
export type TrafficSource = 'human' | 'swarm';

export function swarmIdentity(agentId: string): string {
  return `swarm_${agentId}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Perception contract: the DOM attributes the web app renders and swarm agents read.
// Agents perceive the page only through these (plus visible text). None of them carries the variant.
// ---------------------------------------------------------------------------------------------------------------

export const PERCEPTION = {
  /** On the first-screen root. Value: 'planner'. `data-sl-ready="true"` once flags have loaded. */
  screen: 'data-sl-screen',
  ready: 'data-sl-ready',
  /** On each planner input. Value: the PlanInputs field name. */
  field: 'data-sl-field',
  /** 'true' | 'false' on each field: does answering it need knowledge the visitor may not have? */
  needsKnowledge: 'data-sl-needs-knowledge',
  /** A guided-setup step container. Value: step index (0-based). */
  step: 'data-sl-step',
  /** A selectable answer inside a step. Value: answer id. */
  choice: 'data-sl-choice',
  /** Actions. Values in ACTIONS. */
  action: 'data-sl-action',
  /** Text a visitor reads before acting (counted for reading load). */
  copy: 'data-sl-copy',
  /** Rendered plan verdict, present once a plan exists or is previewed. */
  planResult: 'data-sl-plan-result',
  /** A banner telling the visitor the values are an example. */
  exampleNotice: 'data-sl-example-notice',
} as const;

export const ACTIONS = {
  createPlan: 'create-plan',
  nextStep: 'next-step',
  exportCli: 'export-cli',
  copyLink: 'copy-link',
  editPlan: 'edit-plan',
} as const;

/** Set by the app on <html> after flags load. Telemetry-only: perception must never read it. */
export const VARIANT_DATASET_KEY = 'slVariant';

/** The app exposes this on window so agents (and pagehide) can flush buffered Flagsmith events. */
export const FLUSH_HOOK = '__splitlabFlush';

// ---------------------------------------------------------------------------------------------------------------
// Server HTTP API types (apps/server <-> apps/web)
// ---------------------------------------------------------------------------------------------------------------

export type EnvSlot = 'main' | 'swarm';

export interface RuntimeConfig {
  flagsmith: {
    apiUrl: string;
    /** undefined → SDK default (Flagsmith Cloud ingestion). */
    eventsUrl?: string;
    environmentKey: string;
    swarmEnvironmentKey?: string;
  };
  dashboardUrl?: string;
  labWritable: boolean;
  configured: boolean;
}

export interface VariantResult {
  variant: string;
  evaluations: number;
  conversions: number;
  conversion_rate: number;
}

export interface FlagsmithResults {
  feature: string;
  variants: VariantResult[];
  statistics: {
    p_value: number;
    significant: boolean;
    chance_to_win: Record<string, number>;
    lift: string;
    winner: string | null;
    recommendation: string;
    sample_size_warning?: string | null;
  };
}

export interface ExperimentSnapshot {
  slot: EnvSlot;
  environmentKey: string;
  experiment: {
    id: number;
    name: string;
    hypothesis: string;
    status: string;
    started_at: string | null;
    ended_at: string | null;
    rollout_decision: string | null;
    rollout_variant: number | null;
    metrics: { id: number; metric: number; metric_name: string; aggregation: string; expected_direction: string }[];
    feature: { id: number; name: string; multivariate_options: Record<string, unknown>[] } | null;
  } | null;
  /** Results per metric id (Flagsmith computes one result set per metric). */
  results: { metricId: number; metricName: string; data: FlagsmithResults | null; error?: string }[];
  dashboardLink?: string;
  fetchedAt: string;
  /** Epoch ms when Flagsmith will accept the next results refresh. */
  refreshAvailableAt: number;
  error?: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Swarm telemetry (packages/swarm -> apps/server -> SSE -> apps/web)
// ---------------------------------------------------------------------------------------------------------------

export type AgentStage =
  | 'spawned'
  | 'loaded'
  | 'perceived'
  | 'engaged'
  | 'abandoned'
  | 'created'
  | 'customized'
  | 'exported'
  | 'done'
  | 'error';

export interface AgentEvent {
  runId: string;
  agentId: string;
  persona: string;
  stage: AgentStage;
  at: number;
  /** Human-readable reason, e.g. "3 empty fields needing knowledge it lacks; patience ran out". */
  note?: string;
  /** Only on 'done': variant observed after the session (telemetry). */
  variant?: VariantValue;
  /** Only on 'perceived': what the agent saw (variant-free). */
  perception?: Perception;
  /** Only on 'perceived'/'engaged': probability the agent computed. */
  pEngage?: number;
  durationMs?: number;
}

export interface Perception {
  emptyFields: number;
  emptyKnowledgeFields: number;
  prefilledFields: number;
  steps: number;
  wordsToRead: number;
  hasExampleNotice: boolean;
  hasResultPreview: boolean;
  hasCreateAction: boolean;
}

export interface SwarmRunConfig {
  agents: number;
  concurrency: number;
  /** Persona key → weight. Missing keys use the default mix. */
  mix?: Record<string, number>;
  /** Multiplier on simulated human dwell/typing time (1 = real time). */
  timeScale: number;
  targetUrl: string;
  seed?: number;
}

export interface SwarmStatus {
  running: boolean;
  runId: string | null;
  config: SwarmRunConfig | null;
  startedAt: number | null;
  finishedAt: number | null;
  counts: Record<AgentStage, number>;
  byPersona: Record<string, { agents: number; created: number; customized: number; exported: number; abandoned: number }>;
  byVariant: Record<string, { agents: number; created: number; customized: number; exported: number }>;
  byPersonaVariant: Record<string, Record<string, { agents: number; created: number }>>;
}

export interface SavedPlan {
  id: string;
  inputs: PlanInputs;
  createdAt: string;
}
