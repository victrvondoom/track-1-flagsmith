/**
 * pnpm swarm --url http://localhost:3000 --agents 200 --concurrency 6 --time-scale 0.05 [--seed 42] [--mix rushed-first-timer=2,student=1]
 */
import { parseArgs } from 'node:util';
import { PERSONAS } from './personas.js';
import { createSwarm } from './orchestrator.js';
import type { SwarmStatus } from '@splitlab/experiment';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: process.env.SWARM_TARGET_URL || 'http://localhost:3000' },
    agents: { type: 'string', default: '100' },
    concurrency: { type: 'string', default: '6' },
    'time-scale': { type: 'string', default: '0.05' },
    seed: { type: 'string' },
    mix: { type: 'string' },
    quiet: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log(`Splitlab persona swarm\n\n  --url <app url>   --agents <n>   --concurrency <n>   --time-scale <x>   --seed <n>\n  --mix key=w,key=w (personas: ${PERSONAS.map((p) => p.key).join(', ')})`);
  process.exit(0);
}

const mix = values.mix
  ? Object.fromEntries(values.mix.split(',').map((kv) => { const [k, w] = kv.split('='); return [k!.trim(), Number(w)]; }))
  : undefined;

const swarm = createSwarm();
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
const line = (s: SwarmStatus) =>
  `agents ${s.counts.done}/${s.config?.agents ?? 0}  engaged ${s.counts.engaged}  created ${s.counts.created}  abandoned ${s.counts.abandoned}  errors ${s.counts.error}`;

process.on('SIGINT', () => { console.log('\nstopping…'); void swarm.stop(); });

const runId = await swarm.start({
  agents: Number(values.agents), concurrency: Number(values.concurrency), timeScale: Number(values['time-scale']),
  targetUrl: values.url!, seed: values.seed ? Number(values.seed) : undefined, mix,
}, values.quiet ? undefined : (e) => { if (e.stage === 'error') console.error(`\n[${e.agentId}] error: ${e.note}`); });
console.log(`run ${runId} → ${values.url}`);
const tick = setInterval(() => process.stdout.write(`\r${line(swarm.status())}   `), 1000);
await swarm.whenIdle();
clearInterval(tick);
const s = swarm.status();
console.log(`\r${line(s)}\n`);
console.log('By variant (observed after each session):');
console.table(Object.fromEntries(Object.entries(s.byVariant).map(([v, r]) => [v, { agents: r.agents, created: r.created, rate: pct(r.created, r.agents), customized: r.customized, exported: r.exported }])));
console.log('By persona:');
console.table(Object.fromEntries(Object.entries(s.byPersona).map(([p, r]) => [p, { agents: r.agents, created: r.created, rate: pct(r.created, r.agents), abandoned: r.abandoned, exported: r.exported }])));
process.exit(s.counts.error > 0 && s.counts.created === 0 ? 1 : 0);
