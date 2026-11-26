import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../deps.js';

export async function healthRoutes(app: FastifyInstance, deps: AppDeps) {
  const startedAt = Date.now();
  app.get('/api/health', async () => ({
    ok: true,
    configured: Boolean(deps.config.flagsmith.environmentKey),
    adminApi: deps.experiments !== null,
    swarmAvailable: deps.swarm !== null,
    swarmRunning: deps.swarm?.status().running ?? false,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
  }));
}
