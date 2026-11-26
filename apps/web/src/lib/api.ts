import type {
  ExperimentSnapshot,
  EnvSlot,
  PlanInputs,
  RuntimeConfig,
  SavedPlan,
  SwarmRunConfig,
  SwarmStatus,
} from '@splitlab/experiment';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

const LAB_KEY_STORAGE = 'sl-lab-key';

export function getLabKey(): string | null {
  try {
    return sessionStorage.getItem(LAB_KEY_STORAGE);
  } catch {
    return null;
  }
}
export function setLabKey(key: string | null): void {
  try {
    if (key) sessionStorage.setItem(LAB_KEY_STORAGE, key);
    else sessionStorage.removeItem(LAB_KEY_STORAGE);
  } catch {
    /* storage unavailable: key lives only for this call */
  }
}

async function request<T>(path: string, init: RequestInit & { lab?: boolean } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  if (init.lab) {
    const key = getLabKey();
    if (key) headers.set('x-lab-key', key);
  }
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError('Splitlab server is unreachable. Check that it is running.', 0);
  }
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const msg =
      (body && typeof body === 'object' && 'message' in body && typeof (body as { message: unknown }).message === 'string'
        ? (body as { message: string }).message
        : undefined) ?? `Request failed with status ${res.status}`;
    throw new ApiError(msg, res.status, body);
  }
  return body as T;
}

export const api = {
  config: () => request<RuntimeConfig>('/api/config'),
  experiment: (slot: EnvSlot) => request<ExperimentSnapshot>(`/api/experiment?slot=${slot}`),
  refresh: (slot: EnvSlot) =>
    request<{ ok: boolean; retryAfterMs?: number; message?: string }>(`/api/experiment/refresh?slot=${slot}`, {
      method: 'POST',
      lab: true,
      body: '{}',
    }),
  ship: (slot: EnvSlot, variant: string, confirm: string) =>
    request<ExperimentSnapshot>('/api/experiment/ship', {
      method: 'POST',
      lab: true,
      body: JSON.stringify({ slot, variant, confirm }),
    }),
  personas: () => request<PersonaSpecLite[]>('/api/swarm/personas'),
  swarmStatus: () => request<SwarmStatus>('/api/swarm/status'),
  swarmStart: (cfg: Partial<SwarmRunConfig>) =>
    request<{ runId: string }>('/api/swarm/start', { method: 'POST', lab: true, body: JSON.stringify(cfg) }),
  swarmStop: () => request<{ ok: boolean }>('/api/swarm/stop', { method: 'POST', lab: true, body: '{}' }),
  savePlan: (inputs: PlanInputs) => request<SavedPlan>('/api/plans', { method: 'POST', body: JSON.stringify(inputs) }),
  getPlan: (id: string) => request<SavedPlan>(`/api/plans/${encodeURIComponent(id)}`),
};

/** Mirrors @splitlab/swarm PersonaSpec without importing playwright into the browser bundle. */
export interface PersonaSpecLite {
  key: string;
  name: string;
  tagline: string;
  weight: number;
  traits: Record<string, number>;
}
