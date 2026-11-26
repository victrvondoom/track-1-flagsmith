import type { AgentEvent, AgentStage, SwarmRunConfig, SwarmStatus } from '@splitlab/experiment';

export const STAGES: AgentStage[] = ['spawned', 'loaded', 'perceived', 'engaged', 'abandoned', 'created', 'customized', 'exported', 'done', 'error'];

interface AgentRecord { persona: string; created: boolean; customized: boolean; exported: boolean; abandoned: boolean }

/** Folds the AgentEvent stream into a SwarmStatus. Variant breakdowns only use the post-session 'done' telemetry. */
export class StatusAggregator {
  private agents = new Map<string, AgentRecord>();
  status: SwarmStatus = StatusAggregator.empty();

  static empty(): SwarmStatus {
    return {
      running: false, runId: null, config: null, startedAt: null, finishedAt: null,
      counts: Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<AgentStage, number>,
      byPersona: {}, byVariant: {}, byPersonaVariant: {},
    };
  }

  reset(runId: string, config: SwarmRunConfig): void {
    this.agents.clear();
    this.status = { ...StatusAggregator.empty(), running: true, runId, config, startedAt: Date.now() };
  }

  finish(): void {
    this.status.running = false;
    this.status.finishedAt = Date.now();
  }

  apply(e: AgentEvent): void {
    const s = this.status;
    s.counts[e.stage] = (s.counts[e.stage] ?? 0) + 1;
    let rec = this.agents.get(e.agentId);
    if (!rec) {
      rec = { persona: e.persona, created: false, customized: false, exported: false, abandoned: false };
      this.agents.set(e.agentId, rec);
    }
    const p = (s.byPersona[e.persona] ??= { agents: 0, created: 0, customized: 0, exported: 0, abandoned: 0 });
    switch (e.stage) {
      case 'spawned': p.agents++; break;
      case 'created': if (!rec.created) { rec.created = true; p.created++; } break;
      case 'customized': if (!rec.customized) { rec.customized = true; p.customized++; } break;
      case 'exported': if (!rec.exported) { rec.exported = true; p.exported++; } break;
      case 'abandoned': if (!rec.abandoned) { rec.abandoned = true; p.abandoned++; } break;
      case 'done': {
        if (!e.variant) break;
        const v = (s.byVariant[e.variant] ??= { agents: 0, created: 0, customized: 0, exported: 0 });
        v.agents++;
        if (rec.created) v.created++;
        if (rec.customized) v.customized++;
        if (rec.exported) v.exported++;
        const pv = ((s.byPersonaVariant[e.persona] ??= {})[e.variant] ??= { agents: 0, created: 0 });
        pv.agents++;
        if (rec.created) pv.created++;
        break;
      }
      default: break;
    }
  }
}
