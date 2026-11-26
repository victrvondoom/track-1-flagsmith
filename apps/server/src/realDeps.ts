import type { AppDeps, ExperimentService } from './deps.js';
import type { ServerConfig } from './config.js';
import { JsonlPlanStore } from './lib/planStore.js';
import { adminFromEnv, getSnapshot, refreshResults, shipWinner } from '@splitlab/flagsmith-admin';
import { createSwarm, PERSONAS } from '@splitlab/swarm';

/** Wires the real Flagsmith Admin client and Playwright swarm into the app. */
export function realDeps(config: ServerConfig, env: NodeJS.ProcessEnv = process.env): AppDeps {
  const admin = adminFromEnv(env);
  const experiments: ExperimentService | null = admin
    ? {
        getSnapshot: (slot, envKey) => getSnapshot(admin, slot, envKey, config.flagsmith.dashboardUrl),
        refresh: (envKey, id) => refreshResults(admin, envKey, id),
        ship: (envKey, id, variant) => shipWinner(admin, envKey, id, variant),
      }
    : null;
  return {
    config,
    experiments,
    swarm: createSwarm(),
    personas: PERSONAS,
    planStore: new JsonlPlanStore(config.dataDir),
    logger: true,
  };
}
