import { afterAll, beforeEach, expect, it } from 'vitest';
import { closePool, query, withTransaction } from '../../src/core/db/client.js';
import { entitiesRepo } from '../../src/core/db/repositories/entitiesRepo.js';

beforeEach(async () => {
  await query('TRUNCATE notes, tags, note_tags, entities, facts RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await closePool();
});

/** Random vectors around the first axis. The larger the spread, the further from it. */
const ADD_MANY = `
  INSERT INTO entities (user_id, type, name, aliases, embedding)
  SELECT 1, $1, $1 || i, '{}',
         (SELECT array_agg(CASE WHEN d = 1 THEN 1.0 ELSE (random() - 0.5) * $2::float8 + i * 0 END
                           ORDER BY d)::vector
          FROM generate_series(1, 1024) AS d)
  FROM generate_series(1, $3::int) AS i`;

it('finds people even if hundreds of concepts are closer to the query', async () => {
  await query(ADD_MANY, ['concept', 0.02, 500]);
  await query(ADD_MANY, ['person', 0.04, 20]);
  const nearest = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0));

  // Make the database use the similarity index, as it would with a lot of data.
  await query('ANALYZE entities');
  const sql = `SELECT id FROM entities WHERE user_id = 1 AND type = 'person'
               ORDER BY embedding <=> '[${nearest.join(',')}]'::vector LIMIT 5`;
  await withTransaction(async (tx) => {
    await tx.query('SET LOCAL enable_sort = off');
    const plan = JSON.stringify((await tx.query(`EXPLAIN ${sql}`)).rows);
    expect(plan).toContain('entities_embedding_hnsw');
    expect((await tx.query(sql)).rows).toHaveLength(5);
  });
});

it('list pages do not repeat or lose entities of one note', async () => {
  // One command means one creation time, as for entities from one note.
  await query(ADD_MANY, ['person', 0.04, 50]);
  await query(`UPDATE entities SET aliases = '{x}' WHERE id % 3 = 0`);

  const names: string[] = [];
  for (let offset = 0; offset < 50; offset += 7) {
    const { items } = await entitiesRepo.list({ userId: 1, limit: 7, offset });
    names.push(...items.map((e) => e.name));
  }
  expect(new Set(names).size).toBe(50);
  expect(names[0]).toBe('person50');
});
