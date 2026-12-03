import type { MigrationBuilder } from 'node-pg-migrate';

export const up = (pgm: MigrationBuilder): void => {
  pgm.createTable('llm_usage', {
    day: { type: 'date', primaryKey: true },
    tokens: { type: 'bigint', notNull: true },
  });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropTable('llm_usage');
};
