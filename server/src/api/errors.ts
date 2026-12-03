import Anthropic from '@anthropic-ai/sdk';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import type { ApiErrorResponse } from '@pkm/shared';
import { ConflictError, DailyLimitError, NotConfiguredError } from '../core/errors.js';
import { NotANoteError } from '../core/extractor/extractorAgent.js';
import { AgentIncompleteError } from '../core/llm/agentLoop.js';

/** An error that can be shown to the client as is. */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const notFound = (message: string): ApiError => new ApiError(404, 'not_found', message);

interface ErrorInfo {
  status: number;
  error: ApiErrorResponse['error'];
}

function send(reply: FastifyReply, { status, error }: ErrorInfo) {
  const body: ApiErrorResponse = { error };
  return reply.code(status).send(body);
}

const FASTIFY_CODES: Record<number, string> = {
  413: 'payload_too_large',
  415: 'unsupported_media_type',
};

/**
 * An error from Fastify itself, such as bad JSON. We check the FST_ code, not only the status:
 * a 4xx error from Claude must not look like the client's mistake.
 */
function fastifyClientStatus(err: unknown): number | null {
  if (!(err instanceof Error)) return null;
  const { code, statusCode } = err as Error & { code?: unknown; statusCode?: unknown };
  if (typeof code !== 'string' || !code.startsWith('FST_')) return null;
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
    ? statusCode
    : null;
}

/** What to show the client. An unknown error goes to the log but never leaves the server. */
export function describeError(err: unknown, log: FastifyBaseLogger): ErrorInfo {
  const info = (status: number, code: string, message: string): ErrorInfo => ({
    status,
    error: { code, message },
  });

  if (hasZodFastifySchemaValidationErrors(err)) {
    const details = err.validation.map((issue) => ({
      path: issue.instancePath.split('/').filter(Boolean).join('.'),
      message: issue.message ?? 'invalid value',
    }));
    return {
      status: 400,
      error: { code: 'validation_error', message: 'Invalid request', details },
    };
  }
  if (err instanceof ApiError) return info(err.statusCode, err.code, err.message);
  if (err instanceof NotANoteError) {
    return info(422, 'not_a_note', err.agentReply || 'This does not look like a note');
  }
  if (err instanceof ConflictError) return info(409, 'conflict', err.message);
  if (err instanceof DailyLimitError) return info(429, 'daily_limit_reached', err.message);
  if (err instanceof NotConfiguredError) {
    log.warn({ err: err.message }, 'not configured');
    return info(503, 'not_configured', err.message);
  }
  if (err instanceof AgentIncompleteError) {
    log.warn({ status: err.status }, 'agent did not finish');
    return info(502, 'agent_incomplete', `The agent did not finish: ${err.status}`);
  }

  if (err instanceof Anthropic.APIError) {
    log.error({ err: err.message, status: err.status }, 'claude failed');
    return info(502, 'model_unavailable', 'Claude is not responding, try again later');
  }

  const status = fastifyClientStatus(err);
  if (status !== null) {
    return info(status, FASTIFY_CODES[status] ?? 'bad_request', (err as Error).message);
  }

  log.error({ err }, 'unhandled error');
  return info(500, 'internal_error', 'Internal error');
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((_req, reply) =>
    send(reply, { status: 404, error: { code: 'not_found', message: 'Not found' } }),
  );
  app.setErrorHandler((err: unknown, req, reply) => send(reply, describeError(err, req.log)));
}
