import type { MigrationBuilder } from 'node-pg-migrate';

const EMBEDDING_DIM = 1024;

export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable('entities', {
    id: { type: 'serial', primaryKey: true },
    user_id: { type: 'integer', notNull: true, default: 1 },
    type: {
      type: 'text',
      notNull: true,
      check: "type IN ('person', 'place', 'thing', 'concept')",
    },
    name: { type: 'text', notNull: true },
    aliases: {
      type: 'text[]',
      notNull: true,
      default: pgm.func('ARRAY[]::text[]'),
    },
    embedding: { type: `vector(${EMBEDDING_DIM})`, notNull: true },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('now()'),
    },
    updated_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('now()'),
    },
  });

  pgm.createIndex('entities', 'user_id');
  pgm.createIndex('entities', 'type');
  // Case-insensitive search by name (findSimilar step 1)
  pgm.sql(`CREATE INDEX entities_name_lower_idx ON entities (lower(name))`);
  // GIN on aliases, for step 2 (fast ANY search)
  pgm.sql(`CREATE INDEX entities_aliases_gin_idx ON entities USING gin (aliases)`);
  // HNSW with cosine, for step 3 (semantic findSimilar)
  pgm.sql(
    `CREATE INDEX entities_embedding_hnsw ON entities USING hnsw (embedding vector_cosine_ops)`,
  );

  pgm.createTable('facts', {
    id: { type: 'serial', primaryKey: true },
    user_id: { type: 'integer', notNull: true, default: 1 },
    subject_id: {
      type: 'integer',
      notNull: true,
      references: '"entities"',
      onDelete: 'CASCADE',
    },
    predicate: { type: 'text', notNull: true },
    object_value: { type: 'jsonb' },
    object_entity_id: {
      type: 'integer',
      references: '"entities"',
      onDelete: 'CASCADE',
    },
    // A fact without its source note cannot be trusted, so it is deleted with the note.
    source_note_id: {
      type: 'integer',
      notNull: true,
      references: '"notes"',
      onDelete: 'CASCADE',
    },
    confidence: {
      type: 'real',
      notNull: true,
      default: 1,
      check: 'confidence >= 0 AND confidence <= 1',
    },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('now()'),
    },
  });

  // Exactly one of object_value / object_entity_id must be set.
  pgm.addConstraint('facts', 'facts_object_xor', {
    check: `(object_value IS NOT NULL)::int + (object_entity_id IS NOT NULL)::int = 1`,
  });

  pgm.createIndex('facts', 'subject_id');
  pgm.createIndex('facts', 'object_entity_id');
  pgm.createIndex('facts', 'source_note_id');
  pgm.createIndex('facts', 'predicate');
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable('facts');
  pgm.dropTable('entities');
};
