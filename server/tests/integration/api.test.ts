import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const { buildApp } = await import('../../src/api/app.js');
const { closePool, query } = await import('../../src/core/db/client.js');

const app = await buildApp();

// Responses go through the schemas: if the database returns another type, there will be a 500.
beforeAll(async () => {
  await query('TRUNCATE notes, tags, note_tags, entities, facts RESTART IDENTITY CASCADE');
  const zero = `[${Array.from({ length: 1024 }, () => 0).join(',')}]`;
  await query(
    `INSERT INTO notes (content, embedding, embedding_model, source) VALUES ('x', $1, 'm', 'api')`,
    [zero],
  );
  await query(
    `INSERT INTO entities (type, name, aliases, embedding) VALUES
       ('person', 'Sveta', '{Svetik}', $1), ('place', 'Aroma Kava', '{}', $1)`,
    [zero],
  );
  await query(
    `INSERT INTO facts (subject_id, predicate, object_value, object_entity_id, source_note_id, occurred_on)
     VALUES (1, 'drinks_coffee', '{"type":"latte"}', NULL, 1, NULL),
            (1, 'likes', '["tea","coffee"]', NULL, 1, NULL),
            (1, 'visited', NULL, 2, 1, '2026-12-01')`,
  );
});

afterAll(async () => {
  await app.close();
  await closePool();
});

describe('API with a real database', () => {
  it('graph', async () => {
    const res = await app.inject({ url: '/api/graph' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { entities: unknown[]; facts: Array<Record<string, unknown>> };
    expect(body.entities).toHaveLength(2);
    expect(body.facts.map((f) => [f.predicate, f.objectValue, f.occurredOn])).toEqual(
      expect.arrayContaining([
        ['drinks_coffee', { type: 'latte' }, null],
        ['likes', ['tea', 'coffee'], null],
        ['visited', null, '2026-12-01'],
      ]),
    );
  });

  it('entities', async () => {
    const list = await app.inject({ url: '/api/entities?type=person' });
    expect(list.json()).toMatchObject({ total: 1, limit: 50, items: [{ name: 'Sveta' }] });
    const one = await app.inject({ url: '/api/entities/1' });
    expect((one.json() as { facts: unknown[] }).facts).toHaveLength(3);
    expect((await app.inject({ url: '/api/entities/999' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/entities/abc' })).statusCode).toBe(400);
  });

  it('notes: list, one, delete', async () => {
    expect((await app.inject({ url: '/api/notes' })).json()).toMatchObject({ total: 1 });
    expect((await app.inject({ url: '/api/notes/1' })).json()).toMatchObject({ content: 'x' });
    expect((await app.inject({ url: '/api/notes?limit=0' })).statusCode).toBe(400);

    const removed = await app.inject({ method: 'DELETE', url: '/api/notes/1' });
    expect([removed.statusCode, removed.body]).toEqual([204, '']);
    expect((await app.inject({ url: '/api/notes/1' })).statusCode).toBe(404);
  });
});
