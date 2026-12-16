import { Pool, type PoolClient, type QueryResultRow } from "pg";

export interface Queryable {
  query<T extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

declare global {
  // eslint-disable-next-line no-var
  var __wemovePool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __wemoveTestDb: Queryable | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__wemovePool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }
    globalThis.__wemovePool = new Pool({
      connectionString,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return globalThis.__wemovePool;
}

/** Test hook: route all queries to an in-process database (PGlite). */
export function setDbForTests(db: Queryable | undefined) {
  globalThis.__wemoveTestDb = db;
}

export function getDb(): Queryable {
  if (globalThis.__wemoveTestDb) return globalThis.__wemoveTestDb;
  return getPool();
}

export async function query<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<{ rows: T[]; rowCount: number | null }> {
  const res = await getDb().query<T>(text, params);
  return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
}

export async function one<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T | null> {
  const res = await query<T>(text, params);
  return res.rows[0] ?? null;
}

export async function many<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T[]> {
  const res = await query<T>(text, params);
  return res.rows;
}

export type Tx = Queryable & { release?: () => void };

/**
 * Run a function inside a database transaction.
 * Works with both the pg Pool and the PGlite test adapter.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (globalThis.__wemoveTestDb) {
    const db = globalThis.__wemoveTestDb;
    await db.query("BEGIN");
    try {
      const result = await fn(db);
      await db.query("COMMIT");
      return result;
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    }
  }
  const client: PoolClient = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (globalThis.__wemovePool) {
    await globalThis.__wemovePool.end();
    globalThis.__wemovePool = undefined;
  }
}
