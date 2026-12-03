import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** These databases may be wiped: the name can never match the working database. */
const DISPOSABLE = /^[a-z0-9_]+_(evals|test)$/;

function assertDisposable(name: string): void {
  if (!DISPOSABLE.test(name)) {
    throw new Error(`Database "${name}" must not be wiped: the name must end with _evals or _test`);
  }
}

/** Address of the evals database on the same server as the working one. */
export function evalsDatabaseUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.pathname = '/pkm_evals';
  return url.toString();
}

/** Creates an empty database with all migrations. Deletes an old one with the same name. */
export async function recreateDatabase(databaseUrl: string): Promise<void> {
  const name = new URL(databaseUrl).pathname.slice(1);
  assertDisposable(name);
  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  execSync('npm run migrate', {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
}

/** Deletes all rows. Asks the database itself for its name instead of trusting the settings. */
export async function clearDatabase(db: Pick<pg.Pool, 'query'>): Promise<void> {
  const res = await db.query<{ name: string }>('SELECT current_database() AS name');
  assertDisposable(res.rows[0]?.name ?? '');
  await db.query(
    'TRUNCATE notes, tags, note_tags, entities, note_entities, facts, llm_usage RESTART IDENTITY CASCADE',
  );
}
