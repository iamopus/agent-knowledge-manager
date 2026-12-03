import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { ApiError } from './errors.js';

const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest();

/** The comparison always takes the same time, so the token cannot be guessed by timing. */
export function isValidToken(header: string | undefined, expected: string): boolean {
  const token = /^Bearer (.+)$/i.exec(header ?? '')?.[1];
  return token !== undefined && timingSafeEqual(sha256(token), sha256(expected));
}

/**
 * preParsing rather than onRequest: the request counter runs in onRequest,
 * so attempts to guess the token also count towards the limit.
 */
export function requireToken(app: FastifyInstance, expected: string): void {
  app.addHook('preParsing', async (req) => {
    if (!isValidToken(req.headers.authorization, expected)) {
      throw new ApiError(401, 'unauthorized', 'A valid token is required');
    }
  });
}
