import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { EnvSlot, ExperimentSnapshot, VariantValue } from '@splitlab/experiment';
import type { AppDeps } from '../deps.js';
import { TtlCache } from '../lib/cache.js';
import { requireLabKey } from '../lib/labAuth.js';

const SlotQuery = z.object({ slot: z.enum(['main', 'swarm']).default('main') });
const ShipBody = z.object({
  slot: z.enum(['main', 'swarm']).default('main'),
  variant: z.enum(['blank', 'sample', 'guided']),
  confirm: z.string(),
});

export async function experimentRoutes(app: FastifyInstance, deps: AppDeps) {
  const cache = new TtlCache<ExperimentSnapshot>(10_000);
  const guard = requireLabKey(deps.config.labAdminKey);

  const envKeyFor = (slot: EnvSlot) =>
    slot === 'main' ? deps.config.flagsmith.environmentKey : deps.config.flagsmith.swarmEnvironmentKey;

  /** Resolves slot → env key + service, or sends the error and returns null. */
  function resolve(slot: EnvSlot, reply: FastifyReply) {
    const envKey = envKeyFor(slot);
    if (!envKey) {
      reply.code(404).send({
        error: 'slot_not_configured',
        message:
          slot === 'main'
            ? 'FLAGSMITH_ENVIRONMENT_KEY is not set.'
            : 'No swarm environment configured (FLAGSMITH_SWARM_ENVIRONMENT_KEY); swarm traffic uses the main environment.',
      });
      return null;
    }
    if (!deps.experiments) {
      reply.code(503).send({
        error: 'admin_api_not_configured',
        message: 'Set FLAGSMITH_ADMIN_TOKEN (and FLAGSMITH_ADMIN_API_URL) to read experiment results.',
      });
      return null;
    }
    return { envKey, svc: deps.experiments };
  }

  app.get('/api/experiment', async (req, reply) => {
    const q = SlotQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid_query', message: 'slot must be main or swarm' });
    const r = resolve(q.data.slot, reply);
    if (!r) return reply;
    try {
      const snap = await cache.get(q.data.slot, () => r.svc.getSnapshot(q.data.slot, r.envKey));
      reply.header('cache-control', 'no-store');
      return snap;
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'experiment snapshot failed');
      return reply.code(502).send({ error: 'flagsmith_unreachable', message: 'Could not read the experiment from Flagsmith.' });
    }
  });

  app.post('/api/experiment/refresh', { preHandler: guard }, async (req, reply) => {
    const q = SlotQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid_query', message: 'slot must be main or swarm' });
    const r = resolve(q.data.slot, reply);
    if (!r) return reply;
    try {
      const snap = await cache.get(q.data.slot, () => r.svc.getSnapshot(q.data.slot, r.envKey));
      if (!snap.experiment) return reply.code(404).send({ error: 'no_experiment', message: 'No experiment found in this environment. Run pnpm provision.' });
      const res = await r.svc.refresh(r.envKey, snap.experiment.id);
      cache.invalidate(q.data.slot);
      if (!res.ok) return reply.code(429).send({ ...res, error: 'refresh_rate_limited' });
      return res;
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'refresh failed');
      return reply.code(502).send({ error: 'flagsmith_unreachable', message: 'Could not refresh results in Flagsmith.' });
    }
  });

  app.post('/api/experiment/ship', { preHandler: guard }, async (req, reply) => {
    const b = ShipBody.safeParse(req.body);
    if (!b.success) {
      return reply.code(400).send({ error: 'invalid_body', message: 'Expected { slot, variant: blank|sample|guided, confirm }' });
    }
    const { slot, variant, confirm } = b.data;
    if (confirm !== `SHIP ${variant}`) {
      return reply.code(400).send({ error: 'confirm_mismatch', message: `Type "SHIP ${variant}" to confirm.` });
    }
    const r = resolve(slot, reply);
    if (!r) return reply;
    try {
      cache.invalidate(slot);
      const snap = await r.svc.getSnapshot(slot, r.envKey);
      if (!snap.experiment) return reply.code(404).send({ error: 'no_experiment', message: 'No experiment found in this environment.' });
      if (snap.experiment.ended_at) {
        return reply.code(409).send({ error: 'already_ended', message: 'This experiment has already ended; results are frozen.' });
      }
      await r.svc.ship(r.envKey, snap.experiment.id, variant as VariantValue);
      req.log.info({ slot, variant, experimentId: snap.experiment.id }, 'winner shipped');
      cache.invalidate(slot);
      return await r.svc.getSnapshot(slot, r.envKey);
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'ship failed');
      return reply.code(502).send({ error: 'ship_failed', message: (err as Error).message.slice(0, 300) });
    }
  });
}
