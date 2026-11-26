import type { FastifyInstance } from 'fastify';
import { toRuntimeConfig } from '../config.js';
import type { AppDeps } from '../deps.js';

export async function configRoutes(app: FastifyInstance, deps: AppDeps) {
  const runtime = toRuntimeConfig(deps.config);
  app.get('/api/config', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return runtime;
  });
}
