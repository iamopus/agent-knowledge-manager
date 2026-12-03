import type { MigrationBuilder } from 'node-pg-migrate';

const EMBEDDING_DIM = 1024;

export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable('notes', {
    id: { type: 'serial', primaryKey: true },
    user_id: { type: 'integer', notNull: true, default: 1 },
    content: { type: 'text', notNull: true },
    embedding: { type: `vector(${EMBEDDING_DIM})`, notNull: true },
    embedding_model: { type: 'text', notNull: true },
    source: {
      type: 'text',
      notNull: true,
      check: "source IN ('telegram', 'web', 'api')",
    },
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

  pgm.createIndex('notes', 'user_id');
  pgm.createIndex('notes', 'created_at');

  // HNSW index with cosine distance: Voyage v3 recommends cosine.
  // m and ef_construction stay at their defaults (16 / 64): enough for thousands of notes.
  pgm.sql(`CREATE INDEX notes_embedding_hnsw ON notes USING hnsw (embedding vector_cosine_ops)`);

  pgm.createTable('tags', {
    id: { type: 'serial', primaryKey: true },
    user_id: { type: 'integer', notNull: true, default: 1 },
    name: { type: 'text', notNull: true },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('now()'),
    },
  });

  pgm.addConstraint('tags', 'tags_user_name_unique', {
    unique: ['user_id', 'name'],
  });

  pgm.createTable('note_tags', {
    note_id: {
      type: 'integer',
      notNull: true,
      references: '"notes"',
      onDelete: 'CASCADE',
    },
    tag_id: {
      type: 'integer',
      notNull: true,
      references: '"tags"',
      onDelete: 'CASCADE',
    },
  });

  pgm.addConstraint('note_tags', 'note_tags_pk', {
    primaryKey: ['note_id', 'tag_id'],
  });

  pgm.createIndex('note_tags', 'tag_id');
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable('note_tags');
  pgm.dropTable('tags');
  pgm.dropTable('notes');
};
