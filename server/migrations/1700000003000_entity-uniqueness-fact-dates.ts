import type { MigrationBuilder } from 'node-pg-migrate';

export const up = (pgm: MigrationBuilder): void => {
  // Merge existing duplicates into the oldest row, otherwise the index cannot be created.
  pgm.sql(`
    CREATE TEMP TABLE entity_dups ON COMMIT DROP AS
    SELECT id, min(id) OVER (PARTITION BY user_id, type, lower(name)) AS keep_id
    FROM entities
  `);
  pgm.sql(`
    UPDATE facts f SET subject_id = d.keep_id
    FROM entity_dups d WHERE f.subject_id = d.id AND d.id <> d.keep_id
  `);
  pgm.sql(`
    UPDATE facts f SET object_entity_id = d.keep_id
    FROM entity_dups d WHERE f.object_entity_id = d.id AND d.id <> d.keep_id
  `);
  pgm.sql(`
    UPDATE entities e
    SET aliases = ARRAY(
      SELECT DISTINCT a
      FROM entity_dups d
      JOIN entities x ON x.id = d.id
      CROSS JOIN unnest(x.aliases) AS a
      WHERE d.keep_id = e.id
      ORDER BY a
    )
    WHERE e.id IN (SELECT keep_id FROM entity_dups WHERE id <> keep_id)
  `);
  pgm.sql(`
    DELETE FROM entities e
    USING entity_dups d WHERE e.id = d.id AND d.id <> d.keep_id
  `);

  pgm.sql(`
    CREATE UNIQUE INDEX entities_user_type_name_unique
    ON entities (user_id, type, lower(name))
  `);

  pgm.addColumn('facts', { occurred_on: { type: 'date' } });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropColumn('facts', 'occurred_on');
  pgm.sql('DROP INDEX entities_user_type_name_unique');
};
