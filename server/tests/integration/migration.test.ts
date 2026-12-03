import { afterAll, expect, it } from 'vitest';
import { closePool, query, withTransaction } from '../../src/core/db/client.js';
import { up } from '../../migrations/1700000003000_entity-uniqueness-fact-dates.js';

afterAll(async () => {
  await closePool();
});

it('the migration merges old duplicates and keeps their facts and aliases', async () => {
  await query('TRUNCATE notes, tags, note_tags, entities, facts RESTART IDENTITY CASCADE');
  const zero = `[${Array.from({ length: 1024 }, () => 0).join(',')}]`;

  // Roll the migration back inside a transaction, create duplicates and apply it again.
  const rollback = new Error('rollback');
  await withTransaction(async (tx) => {
    await tx.query('DROP INDEX entities_user_type_name_unique');
    await tx.query('ALTER TABLE facts DROP COLUMN occurred_on');
    await tx.query(
      `INSERT INTO entities (type, name, aliases, embedding) VALUES
         ('person', 'Sveta', '{Svetik}', $1), ('person', 'sveta', '{Svetlana}', $1),
         ('place', 'Sveta', '{}', $1)`,
      [zero],
    );
    await tx.query(
      `INSERT INTO notes (content, embedding, embedding_model, source) VALUES ('x', $1, 'm', 'api')`,
      [zero],
    );
    await tx.query(
      `INSERT INTO facts (subject_id, predicate, object_value, source_note_id)
       VALUES (2, 'likes', '"tea"', 1)`,
    );

    const statements: string[] = [];
    up({
      sql: (s: string) => statements.push(s),
      addColumn: () => statements.push('ALTER TABLE facts ADD COLUMN occurred_on date'),
    } as never);
    for (const s of statements) await tx.query(s);

    const entities = await tx.query('SELECT id, name, aliases FROM entities ORDER BY id');
    expect(entities.rows).toEqual([
      { id: 1, name: 'Sveta', aliases: expect.arrayContaining(['Svetik', 'Svetlana']) },
      { id: 3, name: 'Sveta', aliases: [] },
    ]);
    const facts = await tx.query('SELECT subject_id FROM facts');
    expect(facts.rows).toEqual([{ subject_id: 1 }]);
    throw rollback;
  }).catch((err: unknown) => {
    if (err !== rollback) throw err;
  });
});
