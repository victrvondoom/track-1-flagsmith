import { readFileSync } from 'node:fs';
import { FlagsmithAdmin, type AuthScheme } from './client.js';

/** Minimal KEY=VALUE parser (comments, blank lines, optional quotes). Does not override existing vars. */
export function loadEnvFile(path: string, env: NodeJS.ProcessEnv = process.env): boolean {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return false;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (env[key] === undefined || env[key] === '') env[key] = value;
  }
  return true;
}

/**
 * Build an admin client from FLAGSMITH_ADMIN_API_URL / FLAGSMITH_ADMIN_TOKEN / FLAGSMITH_ADMIN_AUTH_SCHEME.
 * FLAGSMITH_API_URL is accepted as a fallback base for self-hosted instances (same host serves both).
 */
export function adminFromEnv(env: NodeJS.ProcessEnv = process.env): FlagsmithAdmin | null {
  const token = env.FLAGSMITH_ADMIN_TOKEN?.trim();
  const apiUrl = (env.FLAGSMITH_ADMIN_API_URL || env.FLAGSMITH_API_URL || 'https://api.flagsmith.com/api/v1/').trim();
  if (!token) return null;
  const scheme = (env.FLAGSMITH_ADMIN_AUTH_SCHEME?.trim() as AuthScheme | undefined) || 'Api-Key';
  if (scheme !== 'Token' && scheme !== 'Api-Key') throw new Error(`FLAGSMITH_ADMIN_AUTH_SCHEME must be "Token" or "Api-Key", got "${scheme}"`);
  return new FlagsmithAdmin({ apiUrl, token, scheme });
}
