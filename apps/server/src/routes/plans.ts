import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../deps.js';
import { PLAN_ID_RE, PlanInputsSchema } from '../lib/planStore.js';
import { RateLimiter } from '../lib/rateLimit.js';

export async function planRoutes(app: FastifyInstance, deps: AppDeps) {
  const limiter = new RateLimiter(20, 60_000);

  app.post('/api/plans', async (req, reply) => {
    const wait = limiter.hit(req.ip);
    if (wait > 0) {
      reply.header('retry-after', Math.ceil(wait / 1000));
      return reply.code(429).send({ error: 'rate_limited', message: 'Too many plans saved; try again shortly.' });
    }
    const parsed = PlanInputsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid_plan',
        message: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      });
    }
    const plan = await deps.planStore.save(parsed.data);
    return reply.code(201).send(plan);
  });

  app.get<{ Params: { id: string } }>('/api/plans/:id', async (req, reply) => {
    const { id } = req.params;
    if (!PLAN_ID_RE.test(id)) return reply.code(404).send({ error: 'not_found', message: 'No such plan.' });
    const plan = await deps.planStore.get(id);
    if (!plan) return reply.code(404).send({ error: 'not_found', message: 'No such plan.' });
    return plan;
  });
}
