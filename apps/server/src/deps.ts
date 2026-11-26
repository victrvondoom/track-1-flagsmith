import type {
  AgentEvent,
  EnvSlot,
  ExperimentSnapshot,
  SwarmRunConfig,
  SwarmStatus,
  VariantValue,
} from '@splitlab/experiment';
import type { PlanStore } from './lib/planStore.js';
import type { ServerConfig } from './config.js';

/** What the server needs from Flagsmith. Implemented over @splitlab/flagsmith-admin in realDeps.ts. */
export interface ExperimentService {
  getSnapshot(slot: EnvSlot, environmentKey: string): Promise<ExperimentSnapshot>;
  refresh(environmentKey: string, experimentId: number): Promise<{ ok: boolean; retryAfterMs?: number; message?: string }>;
  ship(environmentKey: string, experimentId: number, variant: VariantValue): Promise<unknown>;
}

/** Structural view of @splitlab/swarm's SwarmController. */
export interface SwarmLike {
  start(cfg: SwarmRunConfig, onEvent?: (e: AgentEvent) => void): Promise<string>;
  stop(): Promise<void>;
  status(): SwarmStatus;
  subscribe(fn: (e: AgentEvent) => void): () => void;
}

export interface AppDeps {
  config: ServerConfig;
  /** null when the Flagsmith Admin API is not configured. */
  experiments: ExperimentService | null;
  /** null when the swarm cannot run in this process. */
  swarm: SwarmLike | null;
  personas: readonly unknown[];
  planStore: PlanStore;
  logger?: boolean | Record<string, unknown>;
  /** Overridable for tests. */
  heartbeatMs?: number;
  statusThrottleMs?: number;
}
