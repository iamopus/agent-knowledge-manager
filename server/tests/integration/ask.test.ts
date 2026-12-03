import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { AskEvent, AskQuestionResponse } from '@pkm/shared';
import {
  installFakeProviders,
  type FakeReply,
  type FakeRequest,
} from '../support/fakeProviders.js';

let replies: FakeReply[] = [];
let requests: FakeRequest[] = [];
const restoreFetch = installFakeProviders(
  (request) => {
    requests.push(request);
    const next = replies.shift();
    if (!next) throw new Error('the script has ended');
    return next;
  },
  { chunkDelayMs: 5 },
);

const { buildApp } = await import('../../src/api/app.js');
const { closePool, query } = await import('../../src/core/db/client.js');
const { countTokens } = await import('../../src/core/llm/usage.js');

const app = await buildApp();

const search: FakeReply = {
  text: 'Let me look',
  tools: [['semantic_search_notes', { query: 'coffee' }]],
};

const ask = async (payload: Record<string, unknown> = { question: 'What does Sveta drink?' }) =>
  (await app.inject({ method: 'POST', url: '/api/ask', payload })).json() as AskQuestionResponse;

const askStream = async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/ask/stream',
    payload: { question: 'What does Sveta drink?' },
  });
  const events = res.body
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)) as AskEvent);
  return { res, events };
};

const usedTokens = async (): Promise<number> =>
  Number((await query<{ tokens: string }>('SELECT tokens FROM llm_usage')).rows[0]?.tokens ?? 0);

beforeEach(async () => {
  await query(
    'TRUNCATE notes, tags, note_tags, entities, facts, llm_usage RESTART IDENTITY CASCADE',
  );
  const vector = `[${Array.from({ length: 1024 }, () => 1).join(',')}]`;
  await query(
    `INSERT INTO notes (content, embedding, embedding_model, source)
     VALUES ('Sveta drinks latte', $1, 'm', 'api'), ('Oleg likes tea', $1, 'm', 'api')`,
    [vector],
  );
  replies = [];
  requests = [];
});

afterAll(async () => {
  await app.close();
  restoreFetch();
  await closePool();
});

describe('note references', () => {
  it('returns the notes the agent cited', async () => {
    replies = [search, { text: 'Latte [#1]. Oleg: tea [#2], latte [#1].' }];
    const res = await ask();
    expect(res.answer).toBe('Latte [#1]. Oleg: tea [#2], latte [#1].');
    expect(res.sources.map((s) => [s.noteId, s.content])).toEqual([
      [1, 'Sveta drinks latte'],
      [2, 'Oleg likes tea'],
    ]);
    expect(res.steps).toMatchObject([{ tool: 'semantic_search_notes', ok: true }]);
  });

  it('removes invented references', async () => {
    replies = [search, { text: 'Latte [#1] [#77].' }];
    const res = await ask();
    expect(res.answer).toBe('Latte [#1].');
    expect(res.sources).toHaveLength(1);
  });

  it('removes references to notes the agent has not seen', async () => {
    replies = [{ text: 'Latte [#1].' }];
    expect(await ask()).toMatchObject({ answer: 'Latte.', sources: [] });
  });

  it('a note from an earlier answer can be cited', async () => {
    replies = [{ text: 'Yes, lactose-free [#1].' }];
    const res = await ask({
      question: 'Are you sure?',
      history: [
        { role: 'user', content: 'What does Sveta drink?' },
        { role: 'assistant', content: 'Latte [#1].' },
      ],
    });
    expect(res.sources).toHaveLength(1);
    expect(requests[0]?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });
});

describe('streamed answer', () => {
  it('sends the steps, the text in pieces and the result', async () => {
    replies = [search, { text: 'Sveta drinks latte [#1].' }];
    const { res, events } = await askStream();

    expect(res.headers['content-type']).toContain('text/event-stream');
    const types = events.map((e) => e.type).filter((t, i, all) => t !== all[i - 1]);
    expect(types).toEqual(['text', 'reset', 'tool_start', 'tool_end', 'text', 'done']);

    const afterReset = events.slice(events.findIndex((e) => e.type === 'reset'));
    const text = afterReset.map((e) => (e.type === 'text' ? e.delta : '')).join('');
    expect(text).toBe('Sveta drinks latte [#1].');
    expect(afterReset.filter((e) => e.type === 'text').length).toBeGreaterThan(2);
    expect(events.at(-1)).toMatchObject({ type: 'done', answer: text, sources: [{ noteId: 1 }] });
    expect(requests.every((r) => r.stream)).toBe(true);
  });

  it('an error before the first event is a normal response with a status', async () => {
    await query(`INSERT INTO llm_usage (day, tokens) VALUES ((now() AT TIME ZONE 'UTC')::date, 1e9),
                 ((now() AT TIME ZONE 'UTC')::date + 1, 1e9) ON CONFLICT DO NOTHING`);
    const { res } = await askStream();
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: { code: 'daily_limit_reached' } });
  });

  it('a break in the middle is an error event, and the tokens are counted', async () => {
    replies = [{ text: 'Sveta drinks', breakStream: true }];
    const { res, events } = await askStream();
    expect(res.statusCode).toBe(200);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'internal_error' });
    expect(await usedTokens()).toBe(101);
  });

  it('if the client leaves, the agent stops and the tokens are counted', async () => {
    replies = [{ text: 'word '.repeat(400) }, search];
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const gone = new AbortController();
    const res = await fetch(`${address}/api/ask/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'x' }),
      signal: gone.signal,
    });
    await res.body?.getReader().read();
    gone.abort();

    await expect
      .poll(usedTokens)
      .toBe(countTokens({ input_tokens: 100, output_tokens: 1, cache_creation_input_tokens: 0 }));
    expect(requests).toHaveLength(1);
  });

  it('checks the history before calling Claude', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/ask/stream',
      payload: { question: 'x', history: [{ role: 'assistant', content: 'y' }] },
    });
    expect(res.statusCode).toBe(400);
    expect(requests).toHaveLength(0);
  });
});

it('the graph returns all entities even if there are over a thousand', async () => {
  await query(
    `INSERT INTO entities (type, name, aliases, embedding)
     SELECT 'thing', 'thing ' || n, '{}', $1 FROM generate_series(1, 1500) AS n`,
    [`[${Array.from({ length: 1024 }, () => 1).join(',')}]`],
  );
  const graph = (await app.inject({ url: '/api/graph' })).json() as { entities: unknown[] };
  expect(graph.entities).toHaveLength(1500);
});
