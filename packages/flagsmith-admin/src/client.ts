/**
 * Typed client for the Flagsmith Admin REST API (the parts Splitlab needs: environments, warehouse connections,
 * multivariate features, experiment metrics and the experiment lifecycle).
 *
 * The token is only ever placed in the Authorization header; it never appears in errors or logs.
 */

export type AuthScheme = 'Token' | 'Api-Key';

export interface FlagsmithAdminOptions {
  /** Admin API base, e.g. https://api.flagsmith.com/api/v1/ or http://localhost:8000/api/v1/ */
  apiUrl: string;
  token: string;
  scheme?: AuthScheme;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class FlagsmithApiError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  readonly bodySnippet: string;
  /** Parsed from Retry-After or a throttling message, when present. */
  readonly retryAfterMs?: number;

  constructor(o: { status: number; method: string; path: string; bodySnippet: string; retryAfterMs?: number }) {
    super(`Flagsmith ${o.method} ${o.path} failed with ${o.status}: ${o.bodySnippet || '(empty body)'}`);
    this.name = 'FlagsmithApiError';
    this.status = o.status;
    this.method = o.method;
    this.path = o.path;
    this.bodySnippet = o.bodySnippet;
    if (o.retryAfterMs !== undefined) this.retryAfterMs = o.retryAfterMs;
  }
}

// ---- Resource shapes (only the fields Splitlab reads) ----------------------------------------------------------

export interface Environment {
  id: number;
  name: string;
  api_key: string;
  project: number;
}

export interface WarehouseConnection {
  id: number;
  warehouse_type: 'flagsmith' | 'snowflake' | 'clickhouse' | 'databricks' | 'postgres';
  status: 'created' | 'pending_connection' | 'connected' | 'errored';
  status_detail?: string | null;
  name?: string;
  total_events_received?: number | null;
  last_event_received_at?: string | null;
}

export interface MvOption {
  id: number;
  type?: string | null;
  string_value?: string | null;
  integer_value?: number | null;
  boolean_value?: boolean | null;
  default_percentage_allocation?: number;
  key?: string | null;
  feature?: number;
}

export interface Feature {
  id: number;
  name: string;
  type: 'STANDARD' | 'MULTIVARIATE' | string;
  default_enabled: boolean;
  initial_value: string | null;
  multivariate_options: MvOption[];
}

export interface Metric {
  id: number;
  name: string;
  description?: string;
  aggregation: 'occurrence' | 'count' | 'sum' | 'mean';
  direction: 'up' | 'down' | 'informational';
  definition: { version: number; event: string; [k: string]: unknown };
}

export type ApiExpectedDirection = 'increase' | 'decrease' | 'not_increase' | 'not_decrease';
export type ExperimentStatus = 'created' | 'running' | 'paused' | 'completed';

export interface ExperimentRolloutInput {
  enabled: boolean;
  rollout_percentage: number;
  feature_state_value: { type: 'string' | 'integer' | 'boolean'; value: string };
  multivariate_feature_state_values: { multivariate_feature_option: number; percentage_allocation: number }[];
}

export interface ExperimentCreateInput {
  feature: number;
  name: string;
  hypothesis: string;
  metrics: { metric: number | string; expected_direction: ApiExpectedDirection }[];
  experiment_rollout: ExperimentRolloutInput;
}

export interface ExperimentDetail {
  id: number;
  name: string;
  hypothesis: string;
  status: ExperimentStatus | string;
  created_at?: string;
  updated_at?: string;
  started_at: string | null;
  ended_at: string | null;
  rollout_decision: 'control' | 'variant' | 'disable' | null;
  rollout_variant: number | null;
  metrics: { id: number; metric: number; metric_name: string; aggregation: string; direction?: string; expected_direction: string }[];
  feature: { id: number; name: string; type?: string; initial_value?: string | null; multivariate_options: Record<string, unknown>[] } | null;
  experiment_rollout?: Record<string, unknown> | null;
}

interface Page<T> {
  count?: number;
  next?: string | null;
  results: T[];
}

type Query = Record<string, string | number | boolean | undefined>;

const SNIPPET_MAX = 400;

function normaliseBase(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

/** Parse Retry-After (seconds or HTTP date) or DRF throttle text "Expected available in 123 seconds". */
export function parseRetryAfterMs(header: string | null, body: string, now = Date.now()): number | undefined {
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }
  const m = /available in\s+(\d+(?:\.\d+)?)\s*second/i.exec(body) ?? /(\d+(?:\.\d+)?)\s*seconds?/i.exec(body);
  if (m?.[1]) return Math.round(Number(m[1]) * 1000);
  return undefined;
}

export class FlagsmithAdmin {
  readonly apiUrl: string;
  readonly #token: string;
  readonly #scheme: AuthScheme;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(o: FlagsmithAdminOptions) {
    if (!o.apiUrl) throw new Error('FlagsmithAdmin: apiUrl is required');
    if (!o.token) throw new Error('FlagsmithAdmin: token is required');
    this.apiUrl = normaliseBase(o.apiUrl);
    this.#token = o.token;
    this.#scheme = o.scheme ?? 'Api-Key';
    this.#fetch = o.fetch ?? globalThis.fetch.bind(globalThis);
    this.#timeoutMs = o.timeoutMs ?? 20_000;
  }

  /** Build an absolute URL for a path relative to apiUrl (absolute URLs, e.g. pagination `next`, pass through). */
  url(path: string, query?: Query): string {
    const u = /^https?:\/\//.test(path) ? new URL(path) : new URL(path.replace(/^\/+/, ''), this.apiUrl);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) u.searchParams.set(k, String(v));
    return u.toString();
  }

  async request<T>(method: string, path: string, o: { body?: unknown; query?: Query } = {}): Promise<T> {
    const url = this.url(path, o.query);
    const shownPath = new URL(url).pathname + new URL(url).search;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.#timeoutMs);
    let res: Response;
    try {
      res = await this.#fetch(url, {
        method,
        headers: {
          Authorization: `${this.#scheme} ${this.#token}`,
          Accept: 'application/json',
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
        signal: ctrl.signal,
      });
    } catch (err) {
      const reason = (err as Error).name === 'AbortError' ? `timed out after ${this.#timeoutMs} ms` : (err as Error).message;
      throw new FlagsmithApiError({ status: 0, method, path: shownPath, bodySnippet: `network error: ${reason}` });
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    if (!res.ok) {
      const retryAfterMs = res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after'), text) : undefined;
      throw new FlagsmithApiError({
        status: res.status,
        method,
        path: shownPath,
        bodySnippet: text.replaceAll(this.#token, '***').slice(0, SNIPPET_MAX),
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      });
    }
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new FlagsmithApiError({ status: res.status, method, path: shownPath, bodySnippet: `non-JSON response: ${text.slice(0, 120)}` });
    }
  }

  /** GET a list endpoint, following `next` links. Accepts both paginated and plain-array responses. */
  async list<T>(path: string, query?: Query, maxPages = 50): Promise<T[]> {
    const first = await this.request<Page<T> | T[]>('GET', path, { query: { page_size: 100, ...query } });
    if (Array.isArray(first)) return first;
    const out = [...(first?.results ?? [])];
    let next = first?.next ?? null;
    for (let i = 1; next && i < maxPages; i++) {
      const page = await this.request<Page<T>>('GET', next);
      out.push(...page.results);
      next = page.next ?? null;
    }
    return out;
  }

  // ---- Environments -------------------------------------------------------------------------------------------
  listEnvironments(projectId: number) {
    return this.list<Environment>('environments/', { project: projectId });
  }
  createEnvironment(projectId: number, name: string) {
    return this.request<Environment>('POST', 'environments/', { body: { name, project: projectId } });
  }

  // ---- Warehouse ----------------------------------------------------------------------------------------------
  listWarehouses(envKey: string) {
    return this.list<WarehouseConnection>(`environments/${envKey}/warehouse-connections/`);
  }
  createWarehouse(envKey: string, body: { warehouse_type: WarehouseConnection['warehouse_type']; name?: string; config?: unknown; credentials?: unknown }) {
    return this.request<WarehouseConnection>('POST', `environments/${envKey}/warehouse-connections/`, { body });
  }

  // ---- Features -----------------------------------------------------------------------------------------------
  listFeatures(projectId: number, search?: string) {
    return this.list<Feature>(`projects/${projectId}/features/`, { search });
  }
  createFeature(projectId: number, body: { name: string; type: 'MULTIVARIATE' | 'STANDARD'; default_enabled: boolean; initial_value: string; description?: string }) {
    return this.request<Feature>('POST', `projects/${projectId}/features/`, { body });
  }
  listMvOptions(projectId: number, featureId: number) {
    return this.list<MvOption>(`projects/${projectId}/features/${featureId}/mv-options/`);
  }
  createMvOption(projectId: number, featureId: number, body: { string_value: string; key: string; default_percentage_allocation: number }) {
    return this.request<MvOption>('POST', `projects/${projectId}/features/${featureId}/mv-options/`, {
      body: { type: 'unicode', feature: featureId, ...body },
    });
  }

  // ---- Metrics ------------------------------------------------------------------------------------------------
  listMetrics(envKey: string) {
    return this.list<Metric>(`environments/${envKey}/experiment-metrics/`);
  }
  createMetric(envKey: string, body: Omit<Metric, 'id'>) {
    return this.request<Metric>('POST', `environments/${envKey}/experiment-metrics/`, { body });
  }

  // ---- Experiments --------------------------------------------------------------------------------------------
  listExperiments(envKey: string, query?: { status?: ExperimentStatus; q?: string }) {
    return this.list<ExperimentDetail>(`environments/${envKey}/experiments/`, query);
  }
  getExperiment(envKey: string, id: number) {
    return this.request<ExperimentDetail>('GET', `environments/${envKey}/experiments/${id}/`);
  }
  createExperiment(envKey: string, body: ExperimentCreateInput) {
    return this.request<ExperimentDetail>('POST', `environments/${envKey}/experiments/`, { body });
  }
  startExperiment(envKey: string, id: number) {
    return this.request<ExperimentDetail>('POST', `environments/${envKey}/experiments/${id}/start/`, { body: {} });
  }
  pauseExperiment(envKey: string, id: number) {
    return this.request<ExperimentDetail>('POST', `environments/${envKey}/experiments/${id}/pause/`, { body: {} });
  }
  completeExperiment(envKey: string, id: number, body: { rollout_decision: 'control' | 'variant' | 'disable'; rollout_variant?: number }) {
    return this.request<ExperimentDetail>('POST', `environments/${envKey}/experiments/${id}/complete/`, { body });
  }
  getResults<T = unknown>(envKey: string, id: number, query?: Query) {
    return this.request<T>('GET', `environments/${envKey}/experiments/${id}/results/`, query ? { query } : {});
  }
  refreshResults<T = unknown>(envKey: string, id: number) {
    return this.request<T>('POST', `environments/${envKey}/experiments/${id}/results/refresh/`, { body: {} });
  }
  getExposures<T = unknown>(envKey: string, id: number) {
    return this.request<T>('GET', `environments/${envKey}/experiments/${id}/exposures/`);
  }
}
