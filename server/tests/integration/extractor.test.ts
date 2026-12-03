import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/llm/anthropic.js', () => ({ createMessage: vi.fn() }));
vi.mock('../../src/core/embeddings/voyage.js', () => {
  // The same text gives the same vector, different texts are almost perpendicular.
  const fake = (text: string): number[] => {
    const v = Array.from({ length: 1024 }, () => 0);
    let hash = 0;
    for (const ch of text) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 1024;
    v[hash] = 1;
    return v;
  };
  return {
    VOYAGE_MODEL: 'voyage-3',
    EMBEDDING_DIM: 1024,
    embed: vi.fn(async (text: string) => fake(text)),
    embedMany: vi.fn(async (texts: string[]) => texts.map(fake)),
  };
});

const { createMessage } = await import('../../src/core/llm/anthropic.js');
const { embedMany } = await import('../../src/core/embeddings/voyage.js');
const { extractFromNote } = await import('../../src/core/extractor/extractorAgent.js');
const { makeGetFactsAboutTool } = await import('../../src/core/tools/query/getFactsAbout.js');
const { closePool, query } = await import('../../src/core/db/client.js');

const llm = vi.mocked(createMessage);
let toolId = 0;

type Call = [name: string, input: Record<string, unknown>];

const usage = { input_tokens: 1, output_tokens: 1 };
const callTools = (...calls: Call[]) =>
  ({
    stop_reason: 'tool_use',
    usage,
    content: calls.map(([name, input]) => ({
      type: 'tool_use',
      id: `t${++toolId}`,
      name,
      input,
    })),
  }) as never;
const finish = (text = 'Saved', stop_reason = 'end_turn') =>
  ({ stop_reason, usage, content: [{ type: 'text', text }] }) as never;

/** A scripted model: one item is one response. */
const script = (...responses: never[]) => {
  llm.mockReset();
  for (const r of responses) llm.mockResolvedValueOnce(r);
};

const ingest = (content: string, tags?: string[]) =>
  extractFromNote({ userId: 1, content, source: 'api', ...(tags ? { tags } : {}) });

const count = async (table: 'notes' | 'entities' | 'facts'): Promise<number> => {
  const res = await query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return res.rows[0]?.n ?? -1;
};

beforeEach(async () => {
  await query('TRUNCATE notes, tags, note_tags, entities, facts RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await closePool();
});

describe('saving a note', () => {
  it('saves the text word for word, tags, entities and facts', async () => {
    script(
      callTools(['save_note', { tags: ['coffee'] }]),
      callTools(['upsert_entity', { type: 'person', name: 'Sveta' }]),
      callTools(['upsert_entity', { type: 'place', name: 'Aroma Kava' }]),
      callTools(
        [
          'add_fact',
          {
            subjectRef: 'new:1',
            predicate: 'visited',
            objectRef: 'new:2',
            occurredOn: '2026-12-01',
          },
        ],
        [
          'add_fact',
          { subjectRef: 'new:1', predicate: 'drinks_coffee', objectValue: { type: 'latte' } },
        ],
      ),
      finish(),
    );
    const content = '  Yesterday with   Sveta at Aroma Kava,\nshe had a latte!!! ';
    const summary = await ingest(content, ['personal']);

    expect(summary.note.content).toBe(content);
    expect(summary.note.tags).toEqual(['coffee', 'personal']);
    expect(summary.entities.map((e) => [e.entity.name, e.created])).toEqual([
      ['Sveta', true],
      ['Aroma Kava', true],
    ]);
    expect(summary.facts).toHaveLength(2);
    expect(summary.facts[0]).toMatchObject({ predicate: 'visited', occurredOn: '2026-12-01' });
    expect(summary.facts[1]).toMatchObject({
      objectValue: { type: 'latte' },
      objectEntityId: null,
      occurredOn: null,
    });
  });

  it('does not rename an entity: the new name becomes an alias', async () => {
    script(
      callTools(['save_note', {}]),
      callTools(['upsert_entity', { type: 'person', name: 'Svetlana', aliases: ['Sveta'] }]),
      finish(),
    );
    await ingest('Svetlana, also called Sveta');

    script(
      callTools(['save_note', {}], ['find_entity', { query: 'Sveta', type: 'person' }]),
      callTools([
        'upsert_entity',
        { type: 'person', name: 'Sveta', aliases: ['Svetik'], ref: 'entity:1' },
      ]),
      finish(),
    );
    const second = await ingest('Sveta, Svetik');

    expect(await count('entities')).toBe(1);
    expect(second.entities[0]?.created).toBe(false);
    expect(second.entities[0]?.entity.name).toBe('Svetlana');
    expect(second.entities[0]?.entity.aliases.sort()).toEqual(['Sveta', 'Svetik'].sort());
  });

  it('creates no duplicates in parallel tool calls', async () => {
    script(
      callTools(
        ['save_note', {}],
        ['save_note', {}],
        ['upsert_entity', { type: 'person', name: 'Oleg' }],
        ['upsert_entity', { type: 'person', name: 'oleg' }],
      ),
      finish(),
    );
    await ingest('Oleg');
    expect(await count('notes')).toBe(1);
    expect(await count('entities')).toBe(1);
  });

  it('creates no duplicates when notes are saved at the same time', async () => {
    llm.mockReset();
    llm.mockImplementation(async (params) =>
      params.messages.length === 1
        ? callTools(['save_note', {}], ['upsert_entity', { type: 'person', name: 'Oleg' }])
        : finish(),
    );
    const results = await Promise.all(Array.from({ length: 6 }, () => ingest('Oleg')));
    expect(await count('notes')).toBe(6);
    expect(await count('entities')).toBe(1);
    expect(results.flatMap((r) => r.entities).filter((e) => e.created)).toHaveLength(1);
  });

  it('the same name with different types means different entities', async () => {
    script(
      callTools(
        ['save_note', {}],
        ['upsert_entity', { type: 'thing', name: 'Apple' }],
        ['upsert_entity', { type: 'place', name: 'Apple' }],
      ),
      finish(),
    );
    await ingest('Apple');
    expect(await count('entities')).toBe(2);
  });
});

describe('all or nothing', () => {
  const draftOleg = () =>
    callTools(['save_note', {}], ['upsert_entity', { type: 'person', name: 'Oleg' }]);

  const expectEmpty = async () => {
    expect(await count('notes')).toBe(0);
    expect(await count('entities')).toBe(0);
    expect(await count('facts')).toBe(0);
  };

  it('a Claude error in the middle writes nothing', async () => {
    llm.mockReset();
    llm.mockResolvedValueOnce(draftOleg()).mockRejectedValueOnce(new Error('overloaded'));
    await expect(ingest('Oleg')).rejects.toThrow('overloaded');
    await expectEmpty();
  });

  it('a Voyage error writes nothing', async () => {
    script(draftOleg(), finish());
    vi.mocked(embedMany).mockRejectedValueOnce(new Error('voyage down'));
    await expect(ingest('Oleg')).rejects.toThrow('voyage down');
    await expectEmpty();
  });

  it('a database error on the last fact rolls back the note and entities', async () => {
    script(
      draftOleg(),
      callTools(
        ['add_fact', { subjectRef: 'new:1', predicate: 'likes', objectValue: 'tea' }],
        // Postgres cannot store a null character in jsonb.
        ['add_fact', { subjectRef: 'new:1', predicate: 'likes', objectValue: 'a\u0000b' }],
      ),
      finish(),
    );
    await expect(ingest('Oleg')).rejects.toThrow();
    await expectEmpty();
  });

  it.each([
    ['max_tokens', 'truncated'],
    ['refusal', 'refused'],
  ])('%s writes nothing', async (stopReason, status) => {
    script(draftOleg(), finish('', stopReason));
    await expect(ingest('Oleg')).rejects.toMatchObject({ name: 'AgentIncompleteError', status });
    await expectEmpty();
  });

  it('a text without save_note gives NotANoteError', async () => {
    script(finish('This is a greeting'));
    await expect(ingest('hi')).rejects.toMatchObject({
      name: 'NotANoteError',
      agentReply: 'This is a greeting',
    });
    await expectEmpty();
  });

  it('a wrong ref is returned to the agent as an error, and it can correct itself', async () => {
    script(
      draftOleg(),
      callTools(['add_fact', { subjectRef: 'entity:999', predicate: 'likes', objectValue: 'tea' }]),
      callTools(['add_fact', { subjectRef: 'new:1', predicate: 'likes', objectValue: 'tea' }]),
      finish(),
    );
    const summary = await ingest('Oleg likes tea');
    expect(summary.facts).toHaveLength(1);
    expect(JSON.stringify(llm.mock.calls[2]?.[0].messages)).toContain('Unknown ref');
  });
});

describe('get_facts_about', () => {
  it('for a place, shows which person the fact is about', async () => {
    script(
      callTools(['save_note', {}], ['upsert_entity', { type: 'person', name: 'Illia' }]),
      callTools(['upsert_entity', { type: 'thing', name: 'Klarna' }]),
      callTools(['add_fact', { subjectRef: 'new:1', predicate: 'works_at', objectRef: 'new:2' }]),
      finish(),
    );
    const summary = await ingest('Illia works at Klarna');
    const klarna = summary.entities.find((e) => e.entity.name === 'Klarna');

    const result = await makeGetFactsAboutTool({
      userId: 1,
      seenNotes: new Set(),
      now: new Date(),
    }).handler({
      entity_id: klarna?.entity.id,
    });
    expect(result).toMatchObject({
      facts: [{ subject: { name: 'Illia' }, predicate: 'works_at', object: { name: 'Klarna' } }],
    });
  });
});
