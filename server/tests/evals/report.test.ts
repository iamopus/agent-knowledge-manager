import { describe, expect, it } from 'vitest';
import type { ModelCall } from '../../src/core/llm/callObserver.js';
import { clearDatabase, evalsDatabaseUrl, recreateDatabase } from '../../evals/lib/database.js';
import { costOf, totalCost } from '../../evals/lib/prices.js';
import { percentile, summarize, toMarkdown, type RunInfo } from '../../evals/lib/report.js';
import type { ExampleResult, RunResult } from '../../evals/lib/runner.js';

const tokens = (input = 0, output = 0, cacheWrite = 0, cacheRead = 0) => ({
  input,
  output,
  cacheWrite,
  cacheRead,
});

const call = (over: Partial<ModelCall> = {}): ModelCall => ({
  provider: 'anthropic',
  requestedModel: 'claude-sonnet-4-6',
  model: 'claude-sonnet-4-6',
  tokens: tokens(1_000_000),
  ms: 1,
  stopReason: 'end_turn',
  request: null,
  response: null,
  error: null,
  ...over,
});

const result = (over: Partial<ExampleResult> = {}): ExampleResult => ({
  id: 'x',
  group: 'a',
  rep: 1,
  outcome: 'ok',
  error: null,
  score: { counts: { facts: { tp: 1, fp: 0, fn: 0 } }, problems: [] },
  passed: true,
  output: null,
  ms: 1000,
  cost: 3,
  calls: [call()],
  ...over,
});

const failed = result({ outcome: 'error', error: 'network | down', score: null, passed: false });

const info: RunInfo = {
  model: 'claude-sonnet-4-6',
  startedAt: '2026-03-16T10:00:00.000Z',
  commit: 'abc',
  reps: 1,
  timezone: 'Europe/Kyiv',
};

const run = (results: ExampleResult[], planned = results.length): RunResult => ({
  suite: 'extractor',
  planned,
  results,
  stopped: null,
});

describe('price', () => {
  it.each([
    ['claude-sonnet-4-6', tokens(1e6, 1e6, 1e6, 1e6), 3 + 15 + 3.75 + 0.3],
    ['claude-opus-5-5', tokens(0, 0, 0, 1e6), 0.2],
    ['claude-haiku-4-5-20251001', tokens(1e6, 1e6), 6],
    ['claude-haiku-5-5', tokens(90_000), 0.009],
    // A long request costs more, and cache reads count towards its length.
    ['claude-haiku-5-5', tokens(50_000, 0, 0, 60_000), 0.025 + 0.003],
    ['voyage-3', tokens(1e6), 0.06],
  ])('%s', (model, used, price) => {
    expect(costOf({ model, tokens: used })).toBeCloseTo(price, 8);
  });

  it('an unknown model has an unknown price, not zero', () => {
    expect(totalCost([call(), call({ model: 'claude-new' })])).toBeNull();
  });
});

describe('report', () => {
  it('p95 and p50', () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile(values, 50)).toBe(10);
    expect(percentile([7], 95)).toBe(7);
  });

  it('a failure is not scored but makes the run incomplete', () => {
    const s = summarize(run([result(), failed]), info);
    expect(s).toMatchObject({ scored: 1, errors: 1, valid: false });
    expect(s.passed).toEqual({ passed: 1, total: 1 });
    expect(toMarkdown(s, [result(), failed])).toContain('The numbers are incomplete');
  });

  it('a stopped run is incomplete even without failures', () => {
    expect(summarize(run([result()], 5), info).valid).toBe(false);
  });

  it('notices that another model answered', () => {
    const other = result({ calls: [call({ model: 'claude-haiku-4-5' })] });
    const s = summarize(run([other]), info);
    expect(s.valid).toBe(false);
    expect(toMarkdown(s, [other])).toContain('A different model answered');
    const dated = result({ calls: [call({ model: 'claude-sonnet-4-6-20260101' })] });
    expect(summarize(run([dated]), info).valid).toBe(true);
  });

  it('adds up the cost, tokens and spread between repeats', () => {
    const wrong = result({ rep: 2, passed: false });
    const s = summarize(run([result(), wrong]), { ...info, reps: 2 });
    expect(s).toMatchObject({ cost: 6, costPerExample: 3, passRateByRep: [1, 0] });
    expect(s.tokens.input).toBe(2_000_000);
  });

  it('when everything fails, shows a dash, not 0%', () => {
    const md = toMarkdown(summarize(run([failed]), info), [failed]);
    expect(md).toContain('| **Passed examples** | **— (0 of 0)** |');
    expect(md).toContain('network \\| down');
  });
});

describe('evals database', () => {
  it('uses the same server but its own database', () => {
    expect(evalsDatabaseUrl('postgresql://u:p@db:5432/pkm')).toBe(
      'postgresql://u:p@db:5432/pkm_evals',
    );
  });

  it('refuses to wipe the working database', async () => {
    await expect(recreateDatabase('postgresql://u:p@db:5432/pkm')).rejects.toThrow(
      'must not be wiped',
    );
    const asked: string[] = [];
    const db = {
      query: (sql: string) => {
        asked.push(sql);
        return Promise.resolve({ rows: [{ name: 'pkm' }] });
      },
    };
    await expect(clearDatabase(db as never)).rejects.toThrow('must not be wiped');
    expect(asked).toHaveLength(1);
  });
});
