import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { installFakeProviders, type FakeReply } from '../support/fakeProviders.js';

let replies: Array<FakeReply | (() => Promise<FakeReply>)> = [];
const restoreFetch = installFakeProviders(async () => {
  const next = replies.shift();
  if (!next) throw new Error('the script has ended');
  return typeof next === 'function' ? next() : next;
});

const { extractFromNote } = await import('../../src/core/extractor/extractorAgent.js');
const { deleteNote, getNote, listNotes } = await import('../../src/core/services/notesService.js');
const { factsRepo } = await import('../../src/core/db/repositories/factsRepo.js');
const { makeGetFactsAboutTool } = await import('../../src/core/tools/query/getFactsAbout.js');
const { closePool, query, withTransaction } = await import('../../src/core/db/client.js');
const migration = await import('../../migrations/1700000005000_note-entities.js');

type Tool = [name: string, input: Record<string, unknown>];

const ingest = (...steps: Array<Tool[] | (() => Promise<FakeReply>)>) => {
  replies = [
    { tools: [['save_note', {}]] },
    ...steps.map((s) => (typeof s === 'function' ? s : { tools: s })),
    { text: 'ok' },
  ];
  return extractFromNote({ userId: 1, content: 'note', source: 'api' });
};

const person = (name: string): Tool => ['upsert_entity', { type: 'person', name }];
const thing = (name: string): Tool => ['upsert_entity', { type: 'thing', name }];
const fact = (subjectRef: string, predicate: string, rest: Record<string, unknown>): Tool => [
  'add_fact',
  { subjectRef, predicate, ...rest },
];

const names = async (): Promise<string[]> =>
  (await query<{ name: string }>('SELECT name FROM entities ORDER BY name')).rows.map(
    (r) => r.name,
  );
const currentValues = async (entityId: number) =>
  (await factsRepo.getFactsAbout(entityId, 1))
    .filter((f) => f.supersededById === null)
    .map((f) => f.objectValue)
    .sort();

beforeEach(async () => {
  await query('TRUNCATE notes, tags, note_tags, entities, facts RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  restoreFetch();
  await closePool();
});

describe('deleting a note', () => {
  it('removes only entities that appear nowhere else', async () => {
    const first = await ingest([person('Oleg'), thing('Tea')]);
    await ingest([person('Oleg')]);

    await deleteNote(first.noteId);
    expect(await names()).toEqual(['Oleg']);
  });

  it('keeps an entity without facts while another note mentions it', async () => {
    const first = await ingest([person('Oleg')], [fact('new:1', 'likes', { objectValue: 'tea' })]);
    const second = await ingest([person('Oleg')]);

    await deleteNote(first.noteId);
    expect(await names()).toEqual(['Oleg']);
    await deleteNote(second.noteId);
    expect(await names()).toEqual([]);
  });

  it('shows the entities and facts of a note', async () => {
    const { noteId } = await ingest(
      [person('Illia')],
      [thing('Klarna')],
      [fact('new:1', 'works_at', { objectRef: 'new:2' })],
    );
    const refs = [
      { id: 1, type: 'person', name: 'Illia' },
      { id: 2, type: 'thing', name: 'Klarna' },
    ];
    expect((await listNotes()).items[0]?.entities).toEqual(refs);
    expect(await getNote(noteId)).toMatchObject({
      entities: refs,
      facts: [{ subjectName: 'Illia', objectEntityName: 'Klarna' }],
    });
  });

  it("does not delete someone else's note or a missing one", async () => {
    const { noteId } = await ingest([person('Oleg')]);
    expect(await deleteNote(noteId, 2)).toBe(false);
    expect(await deleteNote(999)).toBe(false);
    expect(await names()).toEqual(['Oleg']);
  });

  it('an entity deleted while the agent was thinking does not leave half a note', async () => {
    const first = await ingest([person('Oleg')]);
    const second = ingest([person('Oleg')], async () => {
      await deleteNote(first.noteId);
      return { tools: [fact('entity:1', 'likes', { objectValue: 'tea' })] };
    });
    await expect(second).rejects.toMatchObject({ name: 'ConflictError' });
    expect((await listNotes()).total).toBe(0);
  });

  it('waits for a note that is referring to the same entity right now', async () => {
    const first = await ingest([person('Oleg')]);
    let deletion: Promise<boolean> | undefined;
    await withTransaction(async (tx) => {
      const note = await tx.query<{ id: number }>(
        `INSERT INTO notes (content, embedding, embedding_model, source)
         SELECT 'second', embedding, 'm', 'api' FROM notes LIMIT 1 RETURNING id`,
      );
      await tx.query('INSERT INTO note_entities VALUES ($1, 1)', [note.rows[0]?.id]);
      deletion = deleteNote(first.noteId);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await deletion).toBe(true);
    expect(await names()).toEqual(['Oleg']);
  });

  it('the migration rebuilds links from facts', async () => {
    await ingest(
      [person('Illia')],
      [thing('Klarna')],
      [fact('new:1', 'works_at', { objectRef: 'new:2' })],
    );
    const statements: string[] = [];
    migration.up({
      createTable: () => undefined,
      addConstraint: () => undefined,
      createIndex: () => undefined,
      sql: (s: string) => statements.push(s),
    } as never);
    await query('TRUNCATE note_entities');
    for (const s of statements) await query(s);
    const links = await query('SELECT note_id, entity_id FROM note_entities ORDER BY entity_id');
    expect(links.rows).toEqual([
      { note_id: 1, entity_id: 1 },
      { note_id: 1, entity_id: 2 },
    ]);
  });
});

describe('outdated facts', () => {
  const works = (value: string, rest: Record<string, unknown> = {}): Tool =>
    fact('entity:1', 'works_at', { objectValue: value, ...rest });

  const start = (rest: Record<string, unknown> = {}) =>
    ingest([person('Illia')], [fact('new:1', 'works_at', { objectValue: 'Klarna', ...rest })]);
  const find: Tool[] = [['find_entity', { query: 'Illia', type: 'person' }]];

  it('a new fact replaces the old one, the history stays', async () => {
    await start();
    const second = await ingest(find, [works('Spotify', { replaces: ['fact:1'] })]);

    expect(second.replacedFacts).toMatchObject([{ id: 1, objectValue: 'Klarna' }]);
    expect(await currentValues(1)).toEqual(['Spotify']);

    const seenNotes = new Set<number>();
    const shown = await makeGetFactsAboutTool({ userId: 1, seenNotes, now: new Date() }).handler({
      entity_id: 1,
    });
    expect(shown).toMatchObject({
      facts: [
        { object: 'Spotify', status: 'current' },
        { object: 'Klarna', status: 'outdated' },
      ],
    });
  });

  it('the agent sees current facts in find_entity and upsert_entity', async () => {
    await start();
    await ingest(find, [works('Spotify', { replaces: ['fact:1'] })]);
    const third = await ingest(find, [person('Illia')]);
    const shown = third.steps
      .filter((s) => s.tool !== 'save_note')
      .map((s) => JSON.stringify(s.output));
    expect(shown).toHaveLength(2);
    for (const output of shown) {
      expect(output).toContain('fact:2');
      expect(output).not.toContain('fact:1');
    }
  });

  it('if the new note is deleted, the old fact is current again', async () => {
    await start();
    const second = await ingest(find, [works('Spotify', { replaces: ['fact:1'] })]);
    await deleteNote(second.noteId);
    expect(await currentValues(1)).toEqual(['Klarna']);
  });

  it('deleting the middle link does not bring back the oldest fact', async () => {
    await start();
    const second = await ingest(find, [works('Spotify', { replaces: ['fact:1'] })]);
    const third = await ingest(find, [works('Bolt', { replaces: ['fact:2'] })]);
    await deleteNote(second.noteId);
    expect(await currentValues(1)).toEqual(['Bolt']);
    await deleteNote(third.noteId);
    expect(await currentValues(1)).toEqual(['Klarna']);
  });

  it.each([
    ['a fact the agent has not seen', { replaces: ['fact:999'] }, {}, 'Unknown fact'],
    [
      'a newer fact',
      { replaces: ['fact:1'], occurredOn: '2020-01-01' },
      { occurredOn: '2026-01-01' },
      'is newer',
    ],
  ])('cannot replace: %s', async (_name, rest, first, message) => {
    await start(first);
    const { steps } = await ingest(find, [works('Spotify', rest)]);
    expect(steps.at(-1)).toMatchObject({ ok: false, error: expect.stringContaining(message) });
    expect(await currentValues(1)).toEqual(['Klarna']);
  });

  it('a fact about one person does not cancel a fact about another', async () => {
    await start();
    const { steps } = await ingest(
      [...find, person('Oleg')],
      [fact('new:1', 'works_at', { objectValue: 'Bolt', replaces: ['fact:1'] })],
    );
    expect(steps.at(-1)).toMatchObject({ ok: false });
    expect(await currentValues(1)).toEqual(['Klarna']);
  });
});
