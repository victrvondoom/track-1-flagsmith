/**
 * pnpm provision -- [--project 1] [--env-key KEY | --create-env Production]
 *                   [--swarm-env-key KEY | --create-swarm-env Swarm] [--warehouse flagsmith] [--start --yes]
 *
 * Idempotent: rerunning reuses everything that exists. Reads .env and infra/.local/flagsmith.env.
 */
import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { adminFromEnv, loadEnvFile } from '../env.js';
import { provision, type EnvTarget, type ProvisionStep } from '../provision.js';

const root = resolve(import.meta.dirname, '../../../..');
loadEnvFile(resolve(root, '.env'));
loadEnvFile(resolve(root, 'infra/.local/flagsmith.env'));

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    'env-key': { type: 'string' },
    'create-env': { type: 'string' },
    'swarm-env-key': { type: 'string' },
    'create-swarm-env': { type: 'string' },
    warehouse: { type: 'string' },
    start: { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log(`Usage: pnpm provision -- [--project ID] [--env-key KEY | --create-env NAME]
       [--swarm-env-key KEY | --create-swarm-env NAME] [--warehouse flagsmith|postgres|clickhouse|...]
       [--start --yes] [--json]
Defaults come from FLAGSMITH_PROJECT_ID, FLAGSMITH_ENVIRONMENT_KEY, FLAGSMITH_SWARM_ENVIRONMENT_KEY.`);
  process.exit(0);
}

const admin = adminFromEnv();
if (!admin) {
  console.error('FLAGSMITH_ADMIN_TOKEN is not set (see .env.example).');
  process.exit(2);
}
const projectId = Number(values.project ?? process.env.FLAGSMITH_PROJECT_ID);
if (!Number.isInteger(projectId) || projectId <= 0) {
  console.error('Set --project or FLAGSMITH_PROJECT_ID.');
  process.exit(2);
}

const envs: EnvTarget[] = [];
const mainKey = values['env-key'] ?? process.env.FLAGSMITH_ENVIRONMENT_KEY;
if (values['create-env']) envs.push({ slot: 'main', createName: values['create-env'] });
else if (mainKey) envs.push({ slot: 'main', envKey: mainKey });
const swarmKey = values['swarm-env-key'] ?? process.env.FLAGSMITH_SWARM_ENVIRONMENT_KEY;
if (values['create-swarm-env']) envs.push({ slot: 'swarm', createName: values['create-swarm-env'] });
else if (swarmKey) envs.push({ slot: 'swarm', envKey: swarmKey });
if (!envs.length) {
  console.error('No environment: pass --env-key KEY or --create-env NAME.');
  process.exit(2);
}

if (values.start && !values.yes) {
  if (!process.stdin.isTTY) {
    console.error('--start locks the flag while the experiment runs. Re-run with --start --yes to confirm.');
    process.exit(2);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('Starting locks the flag and begins serving variations. Start now? [y/N] ');
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) {
    console.error('Not started.');
    process.exit(1);
  }
}

const icon: Record<ProvisionStep['status'], string> = { reused: '=', created: '+', started: '>', skipped: '-', failed: '!' };
const report = await provision({
  admin,
  projectId,
  envs,
  start: values.start,
  ...(values.warehouse ? { warehouseType: values.warehouse as never } : {}),
  log: values.json ? undefined : (s) => console.log(`${icon[s.status]} [${s.scope}] ${s.what}${s.detail ? ` — ${s.detail}` : ''}`),
}).catch((err: Error) => {
  console.error(`! ${err.message}`);
  process.exit(1);
});

if (values.json) console.log(JSON.stringify(report, null, 2));
else {
  console.log('');
  for (const e of report.envs) console.log(`${e.slot.padEnd(5)} ${e.name}: env key ${e.envKey}, experiment ${e.experimentId} (${e.experimentStatus})`);
}
process.exit(report.ok ? 0 : 1);
