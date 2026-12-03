import type { MigrationBuilder } from 'node-pg-migrate';

export const up = (pgm: MigrationBuilder): void => {
  pgm.createExtension('vector', { ifNotExists: true });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropExtension('vector', { ifExists: true });
};
