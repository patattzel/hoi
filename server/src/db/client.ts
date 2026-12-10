import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { config } from '../config.js';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  backend: 'postgres' | 'pglite';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

let dbInstance: DbClient | null = null;

export async function getDb(): Promise<DbClient> {
  if (dbInstance) return dbInstance;

  if (config.databaseUrl) {
    const pool = new Pool({
      connectionString: config.databaseUrl,
      max: 15,
      idleTimeoutMillis: 30_000,
    });

    dbInstance = {
      backend: 'postgres',
      async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
        const res = await pool.query(sql, params);
        return {
          rows: res.rows as T[],
          rowCount: res.rowCount ?? res.rows.length,
        };
      },
      async exec(sql: string): Promise<void> {
        await pool.query(sql);
      },
      async ping(): Promise<boolean> {
        try {
          await pool.query('SELECT 1');
          return true;
        } catch {
          return false;
        }
      },
      async close(): Promise<void> {
        await pool.end();
      },
    };
    return dbInstance;
  }

  // Zero-dependency embedded PostgreSQL via PGlite for local dev & tests
  const pgDataDir =
    process.env.HOI_PGLITE_MEMORY === '1'
      ? undefined
      : path.join(config.dataDir, 'pgdata');

  if (pgDataDir) {
    fs.mkdirSync(pgDataDir, { recursive: true });
  }

  const pglite = new PGlite(pgDataDir);
  await pglite.waitReady;

  dbInstance = {
    backend: 'pglite',
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
      const res = await pglite.query<T>(sql, params);
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    },
    async exec(sql: string): Promise<void> {
      await pglite.exec(sql);
    },
    async ping(): Promise<boolean> {
      try {
        await pglite.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      await pglite.close();
    },
  };

  return dbInstance;
}

export function resetDbForTests(): void {
  dbInstance = null;
}
