import pg from 'pg';
import { config } from '../config.js';
import { logger } from '../logger.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  // Otherwise the index takes the 40 nearest rows and only then checks the type: no people may be left.
  options: '-c hnsw.iterative_scan=strict_order',
  idleTimeoutMillis: 30_000,
});

pool.on('error', (err) => {
  logger.error({ err }, 'Postgres pool error');
});

/** A connection with an open transaction. */
export type Tx = Pick<pg.PoolClient, 'query'>;

export type QueryParams = ReadonlyArray<unknown>;

export async function query<R extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: QueryParams,
): Promise<pg.QueryResult<R>> {
  const started = performance.now();
  try {
    const result = await pool.query<R>(text, params as unknown[] | undefined);
    logger.debug(
      { sql: text, rows: result.rowCount, ms: Math.round(performance.now() - started) },
      'db.query',
    );
    return result;
  } catch (err) {
    logger.error({ err, sql: text }, 'db.query failed');
    throw err;
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}

/**
 * Runs several queries in one transaction.
 * On an exception: ROLLBACK, otherwise COMMIT.
 */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Turns an array of numbers into a pgvector string: `[0.1,0.2,...]`. */
export function toVectorLiteral(values: readonly number[]): string {
  return `[${values.join(',')}]`;
}
