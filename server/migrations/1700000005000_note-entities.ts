import type { MigrationBuilder } from 'node-pg-migrate';

export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable('note_entities', {
    note_id: { type: 'integer', notNull: true, references: '"notes"', onDelete: 'CASCADE' },
    entity_id: { type: 'integer', notNull: true, references: '"entities"', onDelete: 'CASCADE' },
  });
  pgm.addConstraint('note_entities', 'note_entities_pk', { primaryKey: ['note_id', 'entity_id'] });
  pgm.createIndex('note_entities', 'entity_id');

  // Links for old notes are rebuilt from facts. If an entity has no facts, its note is
  // unknown: such an entity stays even after the note is deleted.
  pgm.sql(`
    INSERT INTO note_entities (note_id, entity_id)
    SELECT source_note_id, subject_id FROM facts
    UNION
    SELECT source_note_id, object_entity_id FROM facts WHERE object_entity_id IS NOT NULL
  `);
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable('note_entities');
};
