import {
  ALL_VARIANTS,
  CONTROL,
  EXPERIMENT_NAME,
  FLAG_KEY,
  variantByValue,
  type EnvSlot,
  type ExperimentSnapshot,
  type ExpectedDirection,
  type FlagsmithResults,
  type VariantValue,
} from '@splitlab/experiment';
import { FlagsmithApiError, type ApiExpectedDirection, type ExperimentDetail, type FlagsmithAdmin } from './client.js';

/** Flagsmith accepts five minutes between results refreshes. */
export const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

/** The contract uses descriptive names; the API enum is shorter. */
export function toApiDirection(d: ExpectedDirection): ApiExpectedDirection {
  switch (d) {
    case 'should_not_decrease':
      return 'not_decrease';
    case 'should_not_increase':
      return 'not_increase';
    default:
      return d;
  }
}

const STATUS_RANK: Record<string, number> = { running: 0, paused: 1, created: 2, completed: 3 };

/**
 * Find Splitlab's experiment in an environment: matching name on the FLAG_KEY feature.
 * Prefers a running one, then paused, created, completed; ties broken by most recent creation.
 */
export async function findExperiment(admin: FlagsmithAdmin, envKey: string): Promise<ExperimentDetail | null> {
  const all = await admin.listExperiments(envKey);
  const ours = all.filter((e) => e.name === EXPERIMENT_NAME && (!e.feature || e.feature.name === FLAG_KEY));
  if (!ours.length) return null;
  ours.sort((a, b) => {
    const r = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
    if (r !== 0) return r;
    return Date.parse(b.created_at ?? '') - Date.parse(a.created_at ?? '') || b.id - a.id;
  });
  return ours[0] ?? null;
}

// Results refresh is rate limited per experiment by Flagsmith; remember when we last refreshed so the lab can show
// a countdown even before Flagsmith tells us. Keyed by env+experiment.
const lastRefresh = new Map<string, number>();

function refreshKey(envKey: string, id: number) {
  return `${envKey}:${id}`;
}

export function refreshAvailableAt(envKey: string, id: number): number {
  const last = lastRefresh.get(refreshKey(envKey, id));
  return last ? last + REFRESH_INTERVAL_MS : 0;
}

/** Normalise the results payload; Flagsmith may return one object or a list keyed by metric. */
function pickResults(raw: unknown, metricId: number): FlagsmithResults | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const hit = raw.find((r) => (r as { metric?: number; metric_id?: number }).metric === metricId || (r as { metric_id?: number }).metric_id === metricId);
    return (hit as { results?: FlagsmithResults })?.results ?? (hit as FlagsmithResults) ?? null;
  }
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.variants)) return obj as unknown as FlagsmithResults;
  if (Array.isArray(obj.results)) return pickResults(obj.results, metricId);
  return null;
}

export async function getSnapshot(
  admin: FlagsmithAdmin,
  slot: EnvSlot,
  envKey: string,
  dashboardUrl?: string,
  projectId?: number,
): Promise<ExperimentSnapshot> {
  const fetchedAt = new Date().toISOString();
  let found: ExperimentDetail | null;
  try {
    found = await findExperiment(admin, envKey);
  } catch (err) {
    return { slot, environmentKey: envKey, experiment: null, results: [], fetchedAt, refreshAvailableAt: 0, error: (err as Error).message };
  }
  if (!found) {
    return { slot, environmentKey: envKey, experiment: null, results: [], fetchedAt, refreshAvailableAt: 0, error: 'No Splitlab experiment in this environment. Run `pnpm provision`.' };
  }
  const exp = await admin.getExperiment(envKey, found.id);
  const results: ExperimentSnapshot['results'] = [];
  for (const m of exp.metrics ?? []) {
    try {
      const raw = await admin.getResults(envKey, exp.id, { metric: m.metric });
      results.push({ metricId: m.metric, metricName: m.metric_name, data: pickResults(raw, m.metric) });
    } catch (err) {
      const e = err as FlagsmithApiError;
      results.push({ metricId: m.metric, metricName: m.metric_name, data: null, error: e.status === 404 ? 'No results computed yet' : e.message });
    }
  }
  const base = dashboardUrl?.replace(/\/+$/, '');
  const link = base && projectId ? `${base}/project/${projectId}/environment/${envKey}/experiments/${exp.id}` : undefined;
  return {
    slot,
    environmentKey: envKey,
    experiment: {
      id: exp.id,
      name: exp.name,
      hypothesis: exp.hypothesis,
      status: exp.status,
      started_at: exp.started_at,
      ended_at: exp.ended_at,
      rollout_decision: exp.rollout_decision,
      rollout_variant: exp.rollout_variant,
      metrics: (exp.metrics ?? []).map((m) => ({ id: m.id, metric: m.metric, metric_name: m.metric_name, aggregation: m.aggregation, expected_direction: m.expected_direction })),
      feature: exp.feature ? { id: exp.feature.id, name: exp.feature.name, multivariate_options: exp.feature.multivariate_options ?? [] } : null,
    },
    results,
    ...(link ? { dashboardLink: link } : {}),
    fetchedAt,
    refreshAvailableAt: refreshAvailableAt(envKey, exp.id),
  };
}

export async function refreshResults(
  admin: FlagsmithAdmin,
  envKey: string,
  experimentId: number,
): Promise<{ ok: boolean; retryAfterMs?: number; message?: string }> {
  const key = refreshKey(envKey, experimentId);
  const local = refreshAvailableAt(envKey, experimentId) - Date.now();
  if (local > 0) return { ok: false, retryAfterMs: local, message: 'Flagsmith allows one results refresh every 5 minutes.' };
  try {
    await admin.refreshResults(envKey, experimentId);
    lastRefresh.set(key, Date.now());
    return { ok: true, message: 'Refresh queued. Results update within about a minute.' };
  } catch (err) {
    const e = err as FlagsmithApiError;
    if (e.status === 429) {
      const retry = e.retryAfterMs ?? REFRESH_INTERVAL_MS;
      lastRefresh.set(key, Date.now() + retry - REFRESH_INTERVAL_MS);
      return { ok: false, retryAfterMs: retry, message: 'Flagsmith rate-limits refreshes to one every 5 minutes.' };
    }
    return { ok: false, message: e.message };
  }
}

/** Find the MV option id for a variant value (or key). Control has no MV option. */
export function mvOptionIdFor(exp: ExperimentDetail, variant: VariantValue): number | undefined {
  const spec = variantByValue(variant);
  if (!spec || spec.value === CONTROL.value) return undefined;
  const opts = exp.feature?.multivariate_options ?? [];
  const hit = opts.find((o) => o.key === spec.key || o.string_value === spec.value || o.value === spec.value);
  return typeof hit?.id === 'number' ? hit.id : undefined;
}

/**
 * Ship the winner: complete the experiment with a rollout decision. Control → `control`;
 * a variation → `variant` with its MV option id. Flagsmith then serves that value to everyone.
 */
export async function shipWinner(admin: FlagsmithAdmin, envKey: string, experimentId: number, variant: VariantValue): Promise<ExperimentDetail> {
  if (!ALL_VARIANTS.some((v) => v.value === variant)) throw new Error(`Unknown variant "${variant}"`);
  const exp = await admin.getExperiment(envKey, experimentId);
  if (exp.status === 'completed') throw new Error('Experiment is already completed.');
  if (variant === CONTROL.value) return admin.completeExperiment(envKey, experimentId, { rollout_decision: 'control' });
  const id = mvOptionIdFor(exp, variant);
  if (id === undefined) throw new Error(`No multivariate option found for variant "${variant}"`);
  return admin.completeExperiment(envKey, experimentId, { rollout_decision: 'variant', rollout_variant: id });
}
