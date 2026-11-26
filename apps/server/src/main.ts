import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { realDeps } from './realDeps.js';

const config = loadConfig();
const app = await buildApp(realDeps(config));

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port: config.port, host: config.host });
if (!config.flagsmith.environmentKey) {
  app.log.warn('FLAGSMITH_ENVIRONMENT_KEY is not set: the app boots and shows setup guidance until it is.');
}
