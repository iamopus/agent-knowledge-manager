import { recreateDatabase } from '../../evals/lib/database.js';
import { TEST_DATABASE_URL } from './testDb.js';

export default async function setup(): Promise<void> {
  await recreateDatabase(TEST_DATABASE_URL);
}
