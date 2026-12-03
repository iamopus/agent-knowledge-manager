import type { MigrationBuilder } from 'node-pg-migrate';

export const up = (pgm: MigrationBuilder): void => {
  // Which fact replaced this one. NULL: still true. If the new fact is deleted, the old one is true again.
  pgm.addColumn('facts', {
    superseded_by_id: { type: 'integer', references: '"facts"', onDelete: 'SET NULL' },
  });
  pgm.addConstraint('facts', 'facts_not_superseded_by_itself', {
    check: 'superseded_by_id <> id',
  });
  pgm.createIndex('facts', 'superseded_by_id');
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropColumn('facts', 'superseded_by_id');
};
