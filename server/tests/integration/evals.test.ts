import type { ExpectedEntity, ExpectedFact } from '../../evals/lib/factMatch.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  installFakeProviders,
  type FakeReply,
  type FakeRequest,
} from '../support/fakeProviders.js';

/**
 * Tests the evals themselves. A perfect agent must get 100%, an empty one almost zero,
 * and a network failure must not turn into a score.
 */
let respond: (request: FakeRequest) => FakeReply | Promise<FakeReply>;
/** How many of the next Voyage requests will fail. */
let voyageFailures = 0;
const restoreFetch = installFakeProviders((request) => respond(request), {
  voyageStatus: () => (voyageFailures-- > 0 ? 400 : 200),
});

const { closePool, query } = await import('../../src/core/db/client.js');
const { hasStem, sameName } = await import('../../evals/lib/text.js');
const { runSuite } = await import('../../evals/lib/runner.js');
const { summarize } = await import('../../evals/lib/report.js');
const { answersSuite, worlds } = await import('../../evals/suites/answers.js');
const { duplicatesSuite } = await import('../../evals/suites/duplicates.js');
const { extractorSuite } = await import('../../evals/suites/extractor.js');

const options = { reps: 1, timeoutMs: 20_000, maxCost: 100 };
const info = { model: 'claude-sonnet-4-6', startedAt: '', commit: '', reps: 1, timezone: 'UTC' };

type Suites = typeof extractorSuite | typeof answersSuite | typeof duplicatesSuite;

async function run(suite: Suites, over: Partial<typeof options> & { only?: string[] } = {}) {
  const all = { ...options, ...over };
  // Every suite has its own example type.
  const result =
    suite === extractorSuite
      ? await runSuite(extractorSuite, all)
      : suite === answersSuite
        ? await runSuite(answersSuite, all)
        : await runSuite(duplicatesSuite, all);
  return { ...result, summary: summarize(result, info) };
}

const firstText = (r: FakeRequest): string => String(r.messages[0]?.content);
const lastText = (r: FakeRequest): string => JSON.stringify(r.messages.at(-1)?.content);

/** Tool results of the previous step, in order. */
const toolOutputs = (r: FakeRequest): unknown[] =>
  (r.messages.at(-1)?.content as Array<{ content: string }>).map((b) => JSON.parse(b.content));

const firstVariant = (stem: string): string => stem.split('|')[0] ?? '';

interface Upserted {
  ref: string;
  currentFacts?: Array<{ ref: string; predicate: string }>;
}

/** Records exactly what the dataset expects. */
function ideal(
  entities: readonly ExpectedEntity[],
  facts: readonly ExpectedFact[],
  replaces: readonly string[] = [],
) {
  return (request: FakeRequest): FakeReply => {
    const step = request.messages.length;
    if (step === 1) {
      return {
        tools: [
          ['save_note', {}],
          ...entities.map((e): [string, Record<string, unknown>] => [
            'upsert_entity',
            { type: e.type[0], name: e.names[0], aliases: e.names.slice(1) },
          ]),
        ],
      };
    }
    if (step > 3 || facts.length === 0) return { text: 'Saved.' };
    const upserted = toolOutputs(request).slice(1) as Upserted[];
    const find = (name: string) =>
      upserted[entities.findIndex((e) => e.names.some((n) => sameName(n, name)))];
    return {
      tools: facts.map((f) => [
        'add_fact',
        {
          subjectRef: find(f.subject)?.ref,
          predicate: f.predicate[0],
          ...(f.objectEntity
            ? { objectRef: find(f.objectEntity)?.ref }
            : { objectValue: (f.object ?? []).map(firstVariant).join(' ') }),
          ...(f.occurredOn ? { occurredOn: f.occurredOn } : {}),
          replaces: (find(f.subject)?.currentFacts ?? [])
            .filter((c) => replaces.includes(c.predicate))
            .map((c) => c.ref),
        },
      ]),
    };
  };
}

const extractorExamples = await extractorSuite.load();
const answerExamples = await answersSuite.load();
const duplicateExamples = await duplicatesSuite.load();

const idealExtractor = (request: FakeRequest): FakeReply => {
  const example = extractorExamples.find((e) => firstText(request).includes(e.content));
  if (!example) throw new Error('no example');
  if (!example.isNote) return { text: 'This is not a note.' };
  return ideal(
    example.entities.filter((e) => !e.optional),
    example.facts.filter((f) => !f.optional),
  )(request);
};

const idealAnswers = (request: FakeRequest): FakeReply => {
  const asked = request.messages.filter((m) => typeof m.content === 'string').at(-1);
  // One question can be asked about two worlds: tell them apart by the notes the search returned.
  const candidates = answerExamples.filter((e) => String(asked?.content).endsWith(e.question));
  if (typeof request.messages.at(-1)?.content === 'string') {
    return { tools: [['list_recent_notes', { limit: 20 }]] };
  }
  const [notes] = toolOutputs(request) as [Array<{ noteId: number; content: string }>];
  const example = candidates.find((e) => worlds[e.world]?.notes.length === notes.length);
  if (!example) throw new Error('no example');
  if (example.group === 'no answer') return { text: 'I found nothing about this.' };
  const links = example.sources.map((key) => {
    const text = worlds[example.world]?.notes.find((n) => n.key === key)?.text;
    return `[#${notes.find((n) => n.content === text)?.noteId}]`;
  });
  return { text: `${example.include.map(firstVariant).join(', ')} ${links.join(' ')}` };
};

const idealDuplicates = (request: FakeRequest): FakeReply => {
  const example = duplicateExamples.find((e) =>
    e.notes.some((n) => firstText(request).includes(n.text)),
  );
  if (!example) throw new Error('no example');
  const note = example.notes.findIndex((n) => firstText(request).includes(n.text));
  const entities = example.entities.filter((e) => !e.optional && e.notes.includes(note));

  const mentions = (name: string): number[] =>
    example.entities.find((e) => e.names.some((n) => sameName(n, name)))?.notes ?? [];
  /** Which notes the fact could come from. */
  const notesOf = (f: ExpectedFact): number[] =>
    mentions(f.subject).filter((n) =>
      f.objectEntity
        ? mentions(f.objectEntity).includes(n)
        : f.object?.every((stem) => hasStem(example.notes[n]?.text ?? '', stem)),
    );
  const facts = [
    ...example.current.filter((f) => notesOf(f).at(-1) === note),
    ...example.outdated.filter((f) => notesOf(f)[0] === note),
  ];
  return ideal(
    entities,
    facts,
    example.outdated.flatMap((f) => f.predicate),
  )(request);
};

const saveOnly = (request: FakeRequest): FakeReply =>
  request.messages.length === 1 ? { tools: [['save_note', {}]] } : { text: 'ok' };

beforeEach(() => {
  voyageFailures = 0;
});

afterAll(async () => {
  restoreFetch();
  await closePool();
});

const problemsOf = (r: Awaited<ReturnType<typeof run>>) =>
  r.results.filter((x) => !x.passed).map((x) => [x.id, x.error, x.score?.problems]);

describe('a perfect agent gets 100%', () => {
  it.each([
    ['extractor', extractorSuite, idealExtractor],
    ['answers', answersSuite, idealAnswers],
    ['duplicates', duplicatesSuite, idealDuplicates],
  ] as const)('%s', async (_name, suite, agent) => {
    respond = agent;
    const result = await run(suite);
    expect(problemsOf(result)).toEqual([]);
    expect(result.summary).toMatchObject({ valid: true, errors: 0, incomplete: 0 });
    for (const q of Object.values(result.summary.quality)) {
      expect([q.fp ?? 0, q.fn]).toEqual([0, 0]);
    }
  });
});

describe('an empty agent gets nothing', () => {
  it('extractor: only saves the note', async () => {
    respond = saveOnly;
    const { summary, results } = await run(extractorSuite);
    expect(summary.quality['whole facts']).toMatchObject({ tp: 0, recall: 0 });
    expect(summary.quality['entities']).toMatchObject({ tp: 0, recall: 0 });
    // Only notes with really nothing to extract pass.
    expect(results.filter((r) => r.passed).every((r) => r.group === 'nothing to extract')).toBe(
      true,
    );
  });

  it('answers: always gives the same answer', async () => {
    respond = () => ({ text: 'Yes.' });
    expect((await run(answersSuite)).summary.passed.passed).toBe(0);

    respond = () => ({ text: 'I found nothing about this.' });
    const { results } = await run(answersSuite);
    const groups = new Set(results.filter((r) => r.passed).map((r) => r.group));
    expect([...groups]).toEqual(['no answer']);
  });

  it('duplicates: only saves the note', async () => {
    respond = saveOnly;
    expect((await run(duplicatesSuite)).summary.passed.passed).toBe(0);
  });

  it('duplicates: creates a new row every time', async () => {
    let n = 0;
    respond = (request) =>
      request.messages.length === 1
        ? {
            tools: [
              ['save_note', {}],
              ['upsert_entity', { type: 'person', name: `Oleg ${++n}`, aliases: [] }],
            ],
          }
        : { text: 'ok' };
    const { summary } = await run(duplicatesSuite, { only: ['same-name'] });
    expect(summary.quality['one row']).toMatchObject({ tp: 0, fn: 3 });
  });
});

describe('failures', () => {
  it('a Claude error does not turn into a score, the run stops', async () => {
    respond = () => ({ status: 400 });
    const { results, summary, stopped } = await run(extractorSuite);
    expect(results).toHaveLength(3);
    expect(stopped).toContain('3 failures in a row');
    expect(summary).toMatchObject({ scored: 0, errors: 3, valid: false, passRateByRep: [] });
  });

  it('a Voyage failure is visible although the agent survived it', async () => {
    voyageFailures = 1;
    respond = (request) =>
      request.messages.length === 1
        ? {
            tools: [
              ['save_note', {}],
              ['find_entity', { query: 'Oleg', type: 'person' }],
            ],
          }
        : { text: 'ok' };
    const { results } = await run(extractorSuite, { only: ['meeting'] });
    expect(results[0]).toMatchObject({ outcome: 'error', score: null });
    expect(results[0]?.error).toContain('voyage');
    // Without this check the example would get a score: the note was saved after all.
    expect((await query('SELECT 1 FROM notes')).rowCount).toBe(1);
  });

  it('a timeout is a failure, and the note is not saved', async () => {
    respond = async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return saveOnly(request);
    };
    const { results } = await run(extractorSuite, { only: ['meeting'], timeoutMs: 40 });
    expect(results[0]).toMatchObject({ outcome: 'error', score: null });
    expect((await query('SELECT 1 FROM notes')).rowCount).toBe(0);
  });

  it('a cut-off model response is a fail of the agent', async () => {
    respond = () => ({ text: 'started', stopReason: 'max_tokens' });
    const { summary } = await run(answersSuite, { only: ['coffee', 'unknown-fact'] });
    expect(summary).toMatchObject({ incomplete: 2, errors: 0 });
    expect(summary.passed).toEqual({ passed: 0, total: 2 });
  });

  it('the cost limit stops the run', async () => {
    respond = idealExtractor;
    const { results, stopped, summary } = await run(extractorSuite, { maxCost: 0.0001 });
    expect(results).toHaveLength(1);
    expect(stopped).toContain('spent');
    expect(summary.valid).toBe(false);
  });

  it('an unknown example gives a clear error', async () => {
    await expect(run(extractorSuite, { only: ['no-such-id'] })).rejects.toThrow('no-such-id');
  });
});

describe('conditions', () => {
  it('every example starts with a clean database', async () => {
    respond = idealDuplicates;
    const { results } = await run(duplicatesSuite, { reps: 2, only: ['same-name'] });
    for (const r of results) {
      const { entities } = r.output as { entities: Array<{ id: number }> };
      expect(entities.map((e) => e.id)).toEqual([1]);
    }
  });

  it('the agent sees the date of the example, not the real one', async () => {
    const seen: string[] = [];
    respond = (request) => {
      seen.push(firstText(request));
      return { text: 'This is not a note.' };
    };
    await run(extractorSuite, { only: ['date-year-edge'] });
    expect(seen[0]).toContain('Today: 2026-01-02');
  });

  it('"the last 7 days" is counted from the date of the example', async () => {
    const outputs: string[] = [];
    respond = (request) => {
      if (request.messages.length === 1) return { tools: [['list_recent_notes', { days: 7 }]] };
      outputs.push(lastText(request));
      return { text: 'ok' };
    };
    await run(answersSuite, { only: ['week-notes'] });
    expect(outputs[0]).toContain('strawberries');
    expect(outputs[0]).toContain('half marathon');
    expect(outputs[0]).not.toContain('Spotify');
  });

  it('the report has the agent steps, model, tokens and cost', async () => {
    respond = idealAnswers;
    const { results } = await run(answersSuite, { only: ['coffee'] });
    const claude = results[0]?.calls.filter((c) => c.provider === 'anthropic') ?? [];
    expect(claude).toHaveLength(2);
    expect(claude[0]).toMatchObject({ model: 'claude-sonnet-4-6', stopReason: 'tool_use' });
    expect(JSON.stringify(claude[1]?.request)).toContain('latte');
    expect(JSON.stringify(claude[1]?.response)).toContain('latte');
    // 2 calls: 100 input tokens at $3 and 20 output tokens at $15 per million.
    expect(results[0]?.cost).toBeCloseTo(0.0012, 6);
  });
});
