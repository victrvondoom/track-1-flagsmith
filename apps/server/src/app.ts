import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { flagsmithOrigins } from './config.js';
import type { AppDeps } from './deps.js';
import { LAB_KEY_HEADER } from './lib/labAuth.js';
import { SwarmEventHub } from './lib/sse.js';
import { configRoutes } from './routes/config.js';
import { experimentRoutes } from './routes/experiment.js';
import { healthRoutes } from './routes/health.js';
import { planRoutes } from './routes/plans.js';
import { swarmRoutes } from './routes/swarm.js';

export function contentSecurityPolicy(deps: AppDeps): string {
  const connect = ["'self'", ...flagsmithOrigins(deps.config)].join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    // Motion animates through inline style attributes; no inline <script> is allowed.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    `connect-src ${connect}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      deps.logger === false || deps.logger === undefined
        ? false
        : {
            level: deps.config.logLevel,
            redact: [`req.headers["${LAB_KEY_HEADER}"]`, 'req.headers.authorization', 'req.headers.cookie'],
            ...(typeof deps.logger === 'object' ? deps.logger : {}),
          },
    bodyLimit: 16 * 1024,
    trustProxy: true,
  });

  const csp = contentSecurityPolicy(deps);
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'strict-origin-when-cross-origin');
    reply.header('x-frame-options', 'DENY');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('content-security-policy', csp);
    return payload;
  });

  let hub: SwarmEventHub | null = null;
  if (deps.swarm) {
    const swarm = deps.swarm;
    hub = new SwarmEventHub(() => swarm.status(), {
      heartbeatMs: deps.heartbeatMs,
      statusThrottleMs: deps.statusThrottleMs,
    });
    const unsubscribe = swarm.subscribe((e) => hub!.publish(e));
    app.addHook('onClose', async () => {
      unsubscribe();
      hub?.close();
    });
  }

  await app.register(async (api) => {
    await configRoutes(api, deps);
    await healthRoutes(api, deps);
    await experimentRoutes(api, deps);
    await swarmRoutes(api, deps, hub);
    await planRoutes(api, deps);
  });

  const hasWeb = existsSync(join(deps.config.webDist, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: deps.config.webDist,
      wildcard: false,
      index: false,
      cacheControl: false,
      setHeaders(res, path) {
        // Vite fingerprints everything under assets/, so it can be cached forever; the rest must revalidate.
        res.setHeader(
          'cache-control',
          path.startsWith(join(deps.config.webDist, 'assets')) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  }

  app.setNotFoundHandler(async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (path === '/api' || path.startsWith('/api/')) {
      return reply.code(404).send({ error: 'not_found', message: `No route ${req.method} ${path}` });
    }
    if (hasWeb && (req.method === 'GET' || req.method === 'HEAD')) {
      // Real files (e.g. /favicon.svg) are served directly; everything else falls back to the SPA shell.
      const rel = path.replace(/^\/+/, '');
      if (rel && !rel.includes('..') && existsSync(join(deps.config.webDist, rel))) {
        return reply.sendFile(rel);
      }
      reply.header('cache-control', 'no-cache');
      return reply.type('text/html').sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not_found', message: 'Not found' });
  });

  app.setErrorHandler(async (err: Error & { statusCode?: number; code?: string }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err: err.message }, 'unhandled error');
    return reply.code(status).send({
      error: status === 413 ? 'payload_too_large' : status >= 500 ? 'internal_error' : (err.code ?? 'bad_request'),
      message: status >= 500 ? 'Internal server error' : err.message,
    });
  });

  return app;
}
