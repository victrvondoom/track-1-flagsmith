import { SWARM_QUERY, swarmIdentity, type TrafficSource } from '@splitlab/experiment';

export interface VisitorIdentity {
  id: string;
  source: TrafficSource;
  persona?: string;
  runId?: string;
  traits: Record<string, string | number | boolean>;
}

const VISITOR_KEY = 'sl-visitor-id';

function randomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Exposures and conversions are joined per identity, so the same id must be used for flags and events.
 * Humans get a persistent anonymous id; swarm agents get `swarm_<agent>` from the URL.
 */
export function resolveIdentity(search = window.location.search): VisitorIdentity {
  const q = new URLSearchParams(search);
  const agent = q.get(SWARM_QUERY.agent);
  if (agent && /^[\w-]{1,80}$/.test(agent)) {
    const persona = q.get(SWARM_QUERY.persona) ?? 'unknown';
    const runId = q.get(SWARM_QUERY.run) ?? undefined;
    return {
      id: swarmIdentity(agent),
      source: 'swarm',
      persona,
      runId,
      traits: { traffic_source: 'swarm', persona, ...(runId ? { swarm_run: runId } : {}) },
    };
  }
  let id: string | null = null;
  try {
    id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id = `v_${randomId()}`;
      localStorage.setItem(VISITOR_KEY, id);
    }
  } catch {
    id = `v_${randomId()}`;
  }
  const device = window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop';
  return { id, source: 'human', traits: { traffic_source: 'human', device } };
}
