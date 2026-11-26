import {
  CONTROL,
  EXPERIMENT_NAME,
  FLAG_KEY,
  HYPOTHESIS,
  METRICS,
  VARIATIONS,
  type EnvSlot,
} from '@splitlab/experiment';
import type { Environment, ExperimentDetail, Feature, FlagsmithAdmin, Metric, MvOption, WarehouseConnection } from './client.js';
import { findExperiment, toApiDirection } from './experiment.js';

export type StepStatus = 'reused' | 'created' | 'started' | 'skipped' | 'failed';

export interface ProvisionStep {
  scope: string;
  what: string;
  status: StepStatus;
  detail?: string;
}

export interface EnvTarget {
  slot: EnvSlot;
  /** Use this existing environment… */
  envKey?: string;
  /** …or find/create one by name. */
  createName?: string;
}

export interface ProvisionOptions {
  admin: FlagsmithAdmin;
  projectId: number;
  envs: EnvTarget[];
  /** Start experiments that are not running. Starting locks the flag. */
  start?: boolean;
  /** Warehouse to connect when an environment has none. `flagsmith` = the Flagsmith database (self-hosted trial). */
  warehouseType?: WarehouseConnection['warehouse_type'];
  log?: (step: ProvisionStep) => void;
}

export interface ProvisionedEnv {
  slot: EnvSlot;
  name: string;
  envKey: string;
  experimentId: number;
  experimentStatus: string;
  warehouse: { type: string; status: string } | null;
  metricIds: Record<string, number>;
}

export interface ProvisionReport {
  featureId: number;
  mvOptionIds: Record<string, number>;
  envs: ProvisionedEnv[];
  steps: ProvisionStep[];
  ok: boolean;
}

function optionMatches(o: MvOption, key: string, value: string) {
  return o.key === key || (o.key == null && o.string_value === value);
}

/** Idempotent: every resource is looked up first and only created when missing. Safe to rerun. */
export async function provision(o: ProvisionOptions): Promise<ProvisionReport> {
  const steps: ProvisionStep[] = [];
  const log = (s: ProvisionStep) => {
    steps.push(s);
    o.log?.(s);
  };
  const { admin, projectId } = o;

  // ---- Feature + variations (project level) ----
  const features = await admin.listFeatures(projectId, FLAG_KEY);
  let feature: Feature | undefined = features.find((f) => f.name === FLAG_KEY);
  if (feature) {
    if (feature.type !== 'MULTIVARIATE') {
      log({ scope: 'project', what: `flag ${FLAG_KEY}`, status: 'reused', detail: `type ${feature.type}; variations will be added` });
    } else {
      log({ scope: 'project', what: `flag ${FLAG_KEY}`, status: 'reused', detail: `id ${feature.id}` });
    }
  } else {
    feature = await admin.createFeature(projectId, {
      name: FLAG_KEY,
      type: 'MULTIVARIATE',
      default_enabled: true,
      initial_value: CONTROL.value,
      description: 'Splitlab planner first screen experiment (control = blank).',
    });
    log({ scope: 'project', what: `flag ${FLAG_KEY}`, status: 'created', detail: `id ${feature.id}, control value "${CONTROL.value}"` });
  }

  const existingOptions = await admin.listMvOptions(projectId, feature.id);
  const mvOptionIds: Record<string, number> = {};
  for (const v of VARIATIONS) {
    let opt = existingOptions.find((x) => optionMatches(x, v.key, v.value));
    if (opt) {
      log({ scope: 'project', what: `variation ${v.key}`, status: 'reused', detail: `id ${opt.id}` });
    } else {
      opt = await admin.createMvOption(projectId, feature.id, { string_value: v.value, key: v.key, default_percentage_allocation: 0 });
      log({ scope: 'project', what: `variation ${v.key}`, status: 'created', detail: `id ${opt.id}, value "${v.value}", weight 0` });
    }
    mvOptionIds[v.value] = opt.id;
  }

  // ---- Per environment ----
  const allEnvs = await admin.listEnvironments(projectId);
  const envs: ProvisionedEnv[] = [];
  let ok = true;

  for (const target of o.envs) {
    let env: Environment | undefined;
    if (target.envKey) {
      env = allEnvs.find((e) => e.api_key === target.envKey);
      if (!env) {
        log({ scope: target.slot, what: 'environment', status: 'failed', detail: `no environment with key ${target.envKey} in project ${projectId}` });
        ok = false;
        continue;
      }
      log({ scope: target.slot, what: `environment ${env.name}`, status: 'reused', detail: env.api_key });
    } else if (target.createName) {
      env = allEnvs.find((e) => e.name === target.createName);
      if (env) {
        log({ scope: target.slot, what: `environment ${env.name}`, status: 'reused', detail: env.api_key });
      } else {
        env = await admin.createEnvironment(projectId, target.createName);
        allEnvs.push(env);
        log({ scope: target.slot, what: `environment ${env.name}`, status: 'created', detail: env.api_key });
      }
    } else {
      throw new Error(`Environment target for slot "${target.slot}" needs envKey or createName`);
    }
    const scope = `${target.slot}:${env.name}`;

    // Warehouse
    let warehouse: WarehouseConnection | undefined = (await admin.listWarehouses(env.api_key))[0];
    if (warehouse) {
      log({ scope, what: 'warehouse', status: 'reused', detail: `${warehouse.warehouse_type} (${warehouse.status})` });
    } else if (o.warehouseType) {
      try {
        warehouse = await admin.createWarehouse(env.api_key, {
          warehouse_type: o.warehouseType,
          name: o.warehouseType === 'flagsmith' ? 'Flagsmith database' : `${o.warehouseType} warehouse`,
        });
        log({ scope, what: 'warehouse', status: 'created', detail: `${warehouse.warehouse_type} (${warehouse.status})` });
      } catch (err) {
        log({ scope, what: 'warehouse', status: 'failed', detail: (err as Error).message });
        ok = false;
        continue;
      }
    } else {
      log({ scope, what: 'warehouse', status: 'failed', detail: 'none connected; connect one in Environment Settings > Warehouse (https://docs.flagsmith.com/experimentation/connect-a-warehouse)' });
      ok = false;
      continue;
    }

    // Metrics
    const metrics = await admin.listMetrics(env.api_key);
    const metricIds: Record<string, number> = {};
    for (const spec of METRICS) {
      let m: Metric | undefined = metrics.find((x) => x.definition?.event === spec.event && x.aggregation === spec.aggregation);
      if (m) {
        log({ scope, what: `metric ${spec.name}`, status: 'reused', detail: `id ${m.id}` });
      } else {
        m = await admin.createMetric(env.api_key, {
          name: spec.name,
          description: spec.description,
          aggregation: spec.aggregation,
          direction: spec.direction === 'neutral' ? 'informational' : spec.direction,
          definition: { version: 1, event: spec.event },
        });
        log({ scope, what: `metric ${spec.name}`, status: 'created', detail: `id ${m.id}, ${spec.aggregation} of "${spec.event}"` });
      }
      metricIds[spec.event] = m.id;
    }

    // Experiment
    let exp: ExperimentDetail | null = await findExperiment(admin, env.api_key);
    if (exp && exp.status !== 'completed') {
      log({ scope, what: 'experiment', status: 'reused', detail: `id ${exp.id} (${exp.status})` });
    } else {
      exp = await admin.createExperiment(env.api_key, {
        feature: feature.id,
        name: EXPERIMENT_NAME,
        hypothesis: HYPOTHESIS,
        metrics: METRICS.map((spec) => ({ metric: metricIds[spec.event]!, expected_direction: toApiDirection(spec.expectedDirection) })),
        experiment_rollout: {
          enabled: true,
          rollout_percentage: 100,
          feature_state_value: { type: 'string', value: CONTROL.value },
          multivariate_feature_state_values: VARIATIONS.map((v) => ({ multivariate_feature_option: mvOptionIds[v.value]!, percentage_allocation: v.weight })),
        },
      });
      log({ scope, what: 'experiment', status: 'created', detail: `id ${exp.id}, split ${CONTROL.weight}/${VARIATIONS.map((v) => v.weight).join('/')}` });
    }

    if (o.start && (exp.status === 'created' || exp.status === 'paused')) {
      exp = await admin.startExperiment(env.api_key, exp.id);
      exp = await admin.getExperiment(env.api_key, exp.id);
      log({ scope, what: 'experiment', status: 'started', detail: `status ${exp.status}` });
    } else if (!o.start && exp.status !== 'running') {
      log({ scope, what: 'experiment start', status: 'skipped', detail: 'pass --start --yes to start (locks the flag)' });
    }

    envs.push({
      slot: target.slot,
      name: env.name,
      envKey: env.api_key,
      experimentId: exp.id,
      experimentStatus: exp.status,
      warehouse: warehouse ? { type: warehouse.warehouse_type, status: warehouse.status } : null,
      metricIds,
    });
  }

  return { featureId: feature.id, mvOptionIds, envs, steps, ok };
}
