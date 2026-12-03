import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.js';

export interface DbConnection {
  db: NodePgDatabase<typeof schema>;
  pool: Pool;
}

export function createDb(connectionString?: string): DbConnection {
  const databaseUrl = connectionString ?? process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
  });

  const db = drizzle(pool, { schema });

  return { db, pool };
}
