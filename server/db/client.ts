import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;

export interface DbHandle {
  db: Db;
  pool: Pool;
  /** Cheap liveness probe with a hard timeout; never throws. */
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
}

export function createDb(databaseUrl: string): DbHandle {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 3_000,
    idleTimeoutMillis: 30_000,
  });
  // A pool error (e.g. DB restart) must not crash the process; /ready
  // reports the degradation and queries fail with 503s until it recovers.
  pool.on('error', (err) => {
    console.error(JSON.stringify({ level: 'error', msg: 'pg pool error', err: err.message }));
  });
  const db = drizzle(pool, { schema });
  return {
    db,
    pool,
    ping: async () => {
      try {
        await Promise.race([
          pool.query('select 1'),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1_500)),
        ]);
        return true;
      } catch {
        return false;
      }
    },
    close: () => pool.end(),
  };
}
