import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AgentStage, SwarmRunConfig, SwarmStatus } from '@splitlab/experiment';
import type { AppDeps } from '../deps.js';
import { requireLabKey } from '../lib/labAuth.js';
import type { SwarmEventHub } from '../lib/sse.js';

const STAGES: AgentStage[] = [
  'spawned', 'loaded', 'perceived', 'engaged', 'abandoned', 'created', 'customized', 'exported', 'done', 'error',
];

export function idleStatus(): SwarmStatus {
  return {
    running: false,
    runId: null,
    config: null,
    startedAt: null,
    finishedAt: null,
    counts: Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<AgentStage, number>,
    byPersona: {},
    byVariant: {},
    byPersonaVariant: {},
  };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Body accepted by POST /api/swarm/start. targetUrl is deliberately not accepted from clients: the server
 * only ever points agents at its configured SWARM_TARGET_URL, so the endpoint cannot be used to drive
 * headless browsers at arbitrary hosts.
 */
const StartBody = z
  .object({
    agents: z.number().int().min(1).default(100),
    concurrency: z.number().int().min(1).default(4),
    timeScale: z.number().positive().default(0.1),
    mix: z.record(z.string().regex(/^[a-z0-9_-]{1,40}$/), z.number().min(0).max(1000)).optional(),
    seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
  })
  .strict();

export function toRunConfig(body: z.infer<typeof StartBody>, targetUrl: string): SwarmRunConfig {
  return {
    agents: clamp(body.agents, 1, 2000),
    concurrency: clamp(body.concurrency, 1, 16),
    timeScale: clamp(body.timeScale, 0.01, 1),
    mix: body.mix,
    seed: body.seed,
    targetUrl,
  };
}

export async function swarmRoutes(app: FastifyInstance, deps: AppDeps, hub: SwarmEventHub | null) {
  const guard = requireLabKey(deps.config.labAdminKey);

  app.get('/api/swarm/personas', async () => deps.personas);

  app.get('/api/swarm/status', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return deps.swarm?.status() ?? idleStatus();
  });

  app.post('/api/swarm/start', { preHandler: guard }, async (req, reply) => {
    if (!deps.swarm) return reply.code(503).send({ error: 'swarm_unavailable', message: 'The swarm is not available in this process.' });
    const b = StartBody.safeParse(req.body ?? {});
    if (!b.success) {
      return reply.code(400).send({
        error: 'invalid_body',
        message: b.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      });
    }
    if (deps.swarm.status().running) return reply.code(409).send({ error: 'already_running', message: 'A swarm run is already in progress.' });
    const cfg = toRunConfig(b.data, deps.config.swarmTargetUrl);
    try {
      const runId = await deps.swarm.start(cfg);
      req.log.info({ runId, agents: cfg.agents, concurrency: cfg.concurrency }, 'swarm started');
      hub?.pushStatus();
      return { runId, config: cfg };
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'swarm start failed');
      return reply.code(500).send({ error: 'swarm_start_failed', message: (err as Error).message.slice(0, 300) });
    }
  });

  app.post('/api/swarm/stop', { preHandler: guard }, async (_req, reply) => {
    if (!deps.swarm) return reply.code(503).send({ error: 'swarm_unavailable', message: 'The swarm is not available in this process.' });
    await deps.swarm.stop();
    hub?.pushStatus();
    return deps.swarm.status();
  });

  app.get('/api/swarm/stream', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    if (!hub) {
      res.write(`event: status\ndata: ${JSON.stringify(idleStatus())}\n\n`);
      return;
    }
    const detach = hub.attach(res);
    req.raw.on('close', detach);
  });
}
