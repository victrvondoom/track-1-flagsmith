import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

export const LAB_KEY_HEADER = 'x-lab-key';

/** Constant-time comparison; hashing first makes both buffers the same length regardless of input. */
export function keysMatch(expected: string, provided: string): boolean {
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(provided).digest();
  return timingSafeEqual(a, b);
}

/**
 * preHandler guarding mutating lab endpoints. Disabled entirely (403) when no LAB_ADMIN_KEY is configured,
 * so a public deployment can never be driven by anonymous visitors.
 */
export function requireLabKey(labAdminKey: string | undefined) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!labAdminKey) {
      return reply.code(403).send({
        error: 'lab_disabled',
        message: 'Lab controls are disabled on this server. Set LAB_ADMIN_KEY to enable them.',
      });
    }
    const raw = req.headers[LAB_KEY_HEADER];
    const provided = Array.isArray(raw) ? raw[0] : raw;
    if (!provided || !keysMatch(labAdminKey, provided)) {
      return reply.code(403).send({ error: 'lab_key_invalid', message: 'Missing or wrong lab key (x-lab-key header).' });
    }
  };
}
