const DEFAULT_URL = 'postgresql://pkmusr:pkmpass@localhost:5432/pkm_test';

export const TEST_DATABASE_URL = process.env.PKM_TEST_DATABASE_URL ?? DEFAULT_URL;
export const TEST_DATABASE_NAME = new URL(TEST_DATABASE_URL).pathname.slice(1);

// The tests clear tables. A name ending in _test protects the working database.
if (!/^[a-z0-9_]+_test$/.test(TEST_DATABASE_NAME)) {
  throw new Error(`The test database name must end with _test, not "${TEST_DATABASE_NAME}"`);
}
