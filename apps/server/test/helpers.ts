import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent, ExperimentSnapshot, SwarmRunConfig, SwarmStatus } from '@splitlab/experiment';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { AppDeps, ExperimentService, SwarmLike } from '../src/deps.js';
import { JsonlPlanStore } from '../src/lib/planStore.js';
import { idleStatus } from '../src/routes/swarm.js';

export const LAB_KEY = 'test-lab-key-123';

export function snapshot(over: Partial<ExperimentSnapshot> = {}): ExperimentSnapshot {
  return {
    slot: 'main',
    environmentKey: 'env_main',
    experiment: {
      id: 7, name: 'exp', hypothesis: 'h', status: 'running', started_at: '2026-11-26T00:00:00Z', ended_at: null,
      rollout_decision: null, rollout_variant: null, metrics: [], feature: null,
    },
    results: [],
    fetchedAt: new Date().toISOString(),
    refreshAvailableAt: 0,
    ...over,
  };
}

export function fakeExperiments(over: Partial<ExperimentService> = {}) {
  const calls = { getSnapshot: 0, refresh: [] as unknown[], ship: [] as unknown[] };
  const svc: ExperimentService = {
    async getSnapshot(slot, envKey) {
      calls.getSnapshot++;
      return snapshot({ slot, environmentKey: envKey });
    },
    async refresh(envKey, id) {
      calls.refresh.push({ envKey, id });
      return { ok: true };
    },
    async ship(envKey, id, variant) {
      calls.ship.push({ envKey, id, variant });
      return {};
    },
    ...over,
  };
  return { svc, calls };
}

export function fakeSwarm() {
  let status: SwarmStatus = idleStatus();
  const subs = new Set<(e: AgentEvent) => void>();
  const started: SwarmRunConfig[] = [];
  const swarm: SwarmLike = {
    async start(cfg) {
      started.push(cfg);
      status = { ...status, running: true, runId: 'run1', config: cfg };
      return 'run1';
    },
    async stop() {
      status = { ...status, running: false };
    },
    status: () => status,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
  const emit = (e: AgentEvent) => subs.forEach((f) => f(e));
  return { swarm, started, emit };
}

export async function makeApp(opts: {
  env?: Record<string, string>;
  experiments?: ExperimentService | null;
  swarm?: SwarmLike | null;
  webDist?: string;
} = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'splitlab-test-'));
  const config = loadConfig({
    FLAGSMITH_ENVIRONMENT_KEY: 'env_main',
    LAB_ADMIN_KEY: LAB_KEY,
    DATA_DIR: dataDir,
    WEB_DIST: opts.webDist ?? join(dataDir, 'no-web'),
    ...opts.env,
  });
  const deps: AppDeps = {
    config,
    experiments: opts.experiments === undefined ? fakeExperiments().svc : opts.experiments,
    swarm: opts.swarm === undefined ? fakeSwarm().swarm : opts.swarm,
    personas: [{ key: 'novice' }],
    planStore: new JsonlPlanStore(dataDir),
    logger: false,
    statusThrottleMs: 20,
  };
  const app = await buildApp(deps);
  return { app, deps, dataDir };
}
