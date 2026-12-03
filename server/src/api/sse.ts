import { PassThrough } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiErrorResponse } from '@pkm/shared';
import { ApiError, describeError } from './errors.js';

type ErrorEvent = { type: 'error' } & ApiErrorResponse['error'];

/**
 * Sends events as they appear (Server-Sent Events).
 * An error before the first event is a normal response with a status; after it, an error event.
 * If the client leaves, signal stops the work so that no tokens are wasted.
 */
export async function sendEvents<E extends { type: string }>(
  req: FastifyRequest,
  reply: FastifyReply,
  run: (emit: (event: E) => void, signal: AbortSignal) => Promise<void>,
): Promise<FastifyReply> {
  const gone = new AbortController();
  reply.raw.on('close', () => gone.abort());

  const out = new PassThrough();
  out.on('error', () => undefined); // the client left, there is no one to write to

  let markStarted = (): void => undefined;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const emit = (event: E | ErrorEvent): void => {
    if (!out.destroyed) out.write(`data: ${JSON.stringify(event)}\n\n`);
    markStarted();
  };

  const finished = run(emit, gone.signal);
  await Promise.race([started, finished]).catch((err: unknown) => {
    throw gone.signal.aborted ? new ApiError(499, 'client_closed', 'The client disconnected') : err;
  });

  void finished
    .catch((err: unknown) => {
      if (gone.signal.aborted) req.log.info('client disconnected');
      else emit({ type: 'error', ...describeError(err, req.log).error });
    })
    .finally(() => out.end());

  return reply
    .header('Content-Type', 'text/event-stream; charset=utf-8')
    .header('Cache-Control', 'no-cache, no-transform')
    .header('X-Accel-Buffering', 'no')
    .send(out);
}
