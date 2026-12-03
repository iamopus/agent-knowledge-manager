import Anthropic from '@anthropic-ai/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/services/notesService.js', () => ({ ingestNote: vi.fn() }));
vi.mock('../../src/core/query/queryAgent.js', () => ({ answerQuestion: vi.fn() }));

const { ingestNote } = await import('../../src/core/services/notesService.js');
const { answerQuestion } = await import('../../src/core/query/queryAgent.js');
const { DailyLimitError, NotConfiguredError } = await import('../../src/core/errors.js');
const { NotANoteError } = await import('../../src/core/extractor/extractorAgent.js');
const { AgentIncompleteError } = await import('../../src/core/llm/agentLoop.js');
const { buildApp } = await import('../../src/api/app.js');

const send = async (method: 'GET' | 'POST', url: string, payload?: object | string) => {
  const app = await buildApp();
  const res = await app.inject({
    method,
    url,
    ...(payload !== undefined ? { payload, headers: { 'content-type': 'application/json' } } : {}),
  });
  await app.close();
  return { status: res.statusCode, body: res.json() as { error: Record<string, unknown> } };
};

describe('API errors', () => {
  beforeEach(() => {
    vi.mocked(ingestNote).mockReset();
    vi.mocked(answerQuestion).mockReset();
  });

  it.each([
    [new NotANoteError('This is a greeting'), 422, 'not_a_note', 'This is a greeting'],
    [new AgentIncompleteError('refused'), 502, 'agent_incomplete', /refused/],
    [new DailyLimitError(), 429, 'daily_limit_reached', /limit/],
    [new NotConfiguredError('ANTHROPIC_API_KEY'), 503, 'not_configured', /ANTHROPIC_API_KEY/],
    [new Error('secret'), 500, 'internal_error', 'Internal error'],
  ])('%s → %i %s', async (error, status, code, message) => {
    vi.mocked(ingestNote).mockRejectedValueOnce(error);
    const res = await send('POST', '/api/notes', { content: 'x' });
    expect(res.status).toBe(status);
    expect(res.body.error).toEqual({
      code,
      message: typeof message === 'string' ? message : expect.stringMatching(message),
    });
  });

  it.each([400, 401, 429])('a Claude error %i is not the client’s mistake', async (statusCode) => {
    vi.mocked(answerQuestion).mockRejectedValueOnce(
      Object.assign(new Error('secret'), { status: statusCode, statusCode }),
    );
    const res = await send('POST', '/api/ask', { question: 'who?' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it.each([400, 401, 429, 529])('a Claude response %i → 502 without details', async (status) => {
    vi.mocked(answerQuestion).mockRejectedValueOnce(
      Anthropic.APIError.generate(status, undefined, 'secret', new Headers()),
    );
    const res = await send('POST', '/api/ask', { question: 'who?' });
    expect([res.status, res.body.error.code]).toEqual([502, 'model_unavailable']);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('a wrong field → 400 with the field name', async () => {
    const res = await send('POST', '/api/notes', { content: '' });
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({
      code: 'validation_error',
      message: 'Invalid request',
      details: [{ path: 'content', message: 'content must not be empty' }],
    });
  });

  it('bad JSON → 400', async () => {
    const res = await send('POST', '/api/notes', '{');
    expect([res.status, res.body.error.code]).toEqual([400, 'bad_request']);
  });

  it('a request that is too large → 413', async () => {
    const res = await send('POST', '/api/notes', { content: 'x'.repeat(2_000_000) });
    expect([res.status, res.body.error.code]).toEqual([413, 'payload_too_large']);
  });

  it('an unknown route → 404', async () => {
    const res = await send('GET', '/api/nope');
    expect([res.status, res.body.error.code]).toEqual([404, 'not_found']);
  });

  it('OpenAPI describes every route', async () => {
    const app = await buildApp();
    const res = await app.inject({ url: '/docs/json' });
    await app.close();
    expect(Object.keys((res.json() as { paths: object }).paths).sort()).toEqual([
      '/api/ask',
      '/api/ask/stream',
      '/api/entities',
      '/api/entities/{id}',
      '/api/graph',
      '/api/notes',
      '/api/notes/search',
      '/api/notes/{id}',
    ]);
  });
});
