import { resolve } from 'node:path';
import { z } from 'zod';
import type { RuntimeConfig } from '@splitlab/experiment';

const DEFAULT_API_URL = 'https://edge.api.flagsmith.com/api/v1/';

/** Treat empty strings as unset so `.env` lines like `FOO=` behave like a missing variable. */
const optional = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().optional());
const optionalUrl = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.url({ protocol: /^https?$/ }).optional(),
);

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: optional.default('0.0.0.0'),
  FLAGSMITH_API_URL: optionalUrl.default(DEFAULT_API_URL),
  FLAGSMITH_EVENTS_URL: optionalUrl,
  FLAGSMITH_ENVIRONMENT_KEY: optional,
  FLAGSMITH_SWARM_ENVIRONMENT_KEY: optional,
  FLAGSMITH_DASHBOARD_URL: optionalUrl,
  LAB_ADMIN_KEY: optional,
  SWARM_TARGET_URL: optionalUrl,
  DATA_DIR: optional,
  WEB_DIST: optional,
  LOG_LEVEL: optional.default('info'),
});

export interface ServerConfig {
  port: number;
  host: string;
  flagsmith: {
    apiUrl: string;
    eventsUrl?: string;
    environmentKey?: string;
    swarmEnvironmentKey?: string;
    dashboardUrl?: string;
  };
  /** Never serialised into responses or logs. */
  labAdminKey?: string;
  swarmTargetUrl: string;
  dataDir: string;
  webDist: string;
  logLevel: string;
}

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid server configuration: ${issues}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    host: e.HOST,
    flagsmith: {
      apiUrl: e.FLAGSMITH_API_URL,
      eventsUrl: e.FLAGSMITH_EVENTS_URL,
      environmentKey: e.FLAGSMITH_ENVIRONMENT_KEY,
      swarmEnvironmentKey: e.FLAGSMITH_SWARM_ENVIRONMENT_KEY,
      dashboardUrl: e.FLAGSMITH_DASHBOARD_URL,
    },
    labAdminKey: e.LAB_ADMIN_KEY,
    swarmTargetUrl: e.SWARM_TARGET_URL ?? `http://localhost:${e.PORT}`,
    dataDir: e.DATA_DIR ? resolve(e.DATA_DIR) : resolve(REPO_ROOT, 'data'),
    webDist: e.WEB_DIST ? resolve(e.WEB_DIST) : resolve(REPO_ROOT, 'apps/web/dist'),
    logLevel: e.LOG_LEVEL,
  };
}

/** The browser-safe subset. Only client-side environment keys (public by design) leave the server. */
export function toRuntimeConfig(cfg: ServerConfig): RuntimeConfig {
  return {
    flagsmith: {
      apiUrl: cfg.flagsmith.apiUrl,
      eventsUrl: cfg.flagsmith.eventsUrl,
      environmentKey: cfg.flagsmith.environmentKey ?? '',
      swarmEnvironmentKey: cfg.flagsmith.swarmEnvironmentKey,
    },
    dashboardUrl: cfg.flagsmith.dashboardUrl,
    labWritable: Boolean(cfg.labAdminKey),
    configured: Boolean(cfg.flagsmith.environmentKey),
  };
}

/** Origins the browser must reach: the Flagsmith API and the event ingestion service. */
export function flagsmithOrigins(cfg: ServerConfig): string[] {
  const origins = new Set<string>();
  for (const u of [cfg.flagsmith.apiUrl, cfg.flagsmith.eventsUrl]) {
    if (u) origins.add(new URL(u).origin);
  }
  // Without an explicit events URL the SDK sends events to Flagsmith Cloud ingestion.
  if (!cfg.flagsmith.eventsUrl) origins.add('https://*.flagsmith.com');
  return [...origins];
}
