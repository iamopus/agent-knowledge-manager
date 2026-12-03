import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/query/queryAgent.js', () => ({
  answerQuestion: vi.fn(async () => ({ answer: 'latte', sources: [], steps: [] })),
}));

const { buildApp } = await import('../../src/api/app.js');

const TOKEN = 'correct-token-0123456789abcdef';
const ask = { method: 'POST', url: '/api/ask', payload: { question: 'who?' } } as const;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('token login', () => {
  it.each([
    ['no token', {}],
    ['a wrong token', bearer('wrong-token-0123456789abcdef')],
    ['the start of the token', bearer(TOKEN.slice(0, -1))],
    ['no Bearer word', { authorization: TOKEN }],
  ])('%s → 401', async (_name, headers) => {
    const app = await buildApp({ apiToken: TOKEN });
    const res = await app.inject({ ...ask, headers });
    await app.close();
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });

  it('the right token → 200', async () => {
    const app = await buildApp({ apiToken: TOKEN });
    const res = await app.inject({ ...ask, headers: bearer(TOKEN) });
    await app.close();
    expect([res.statusCode, res.json()]).toEqual([
      200,
      { answer: 'latte', sources: [], steps: [] },
    ]);
  });

  it('every /api route is closed', async () => {
    const app = await buildApp({ apiToken: TOKEN });
    const { paths } = (await app.inject({ url: '/docs/json' })).json() as {
      paths: Record<string, Record<string, unknown>>;
    };
    const statuses: number[] = [];
    for (const [path, methods] of Object.entries(paths)) {
      for (const method of Object.keys(methods)) {
        const res = await app.inject({
          method: method.toUpperCase() as 'GET',
          url: path.replace('{id}', '1'),
        });
        statuses.push(res.statusCode);
      }
    }
    await app.close();
    expect(statuses.length).toBeGreaterThan(8);
    expect(new Set(statuses)).toEqual(new Set([401]));
  });
});

describe('request limit', () => {
  it('questions to the agent: 20 per minute, then 429', async () => {
    const app = await buildApp();
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) codes.push((await app.inject(ask)).statusCode);
    const last = await app.inject(ask);
    await app.close();
    expect(codes.filter((c) => c === 200)).toHaveLength(20);
    expect(last.statusCode).toBe(429);
    expect(last.json()).toMatchObject({ error: { code: 'rate_limited' } });
  });

  it('guessing the token hits the limit too', async () => {
    const app = await buildApp({ apiToken: TOKEN, rateLimitPerMinute: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await app.inject({ url: '/api/notes' })).statusCode);
    await app.close();
    expect(codes).toEqual([401, 401, 401, 429]);
  });
});
