import { mkdir } from 'node:fs/promises';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import pg from 'pg';

export type Row = Record<string, unknown>;

export interface Queryable {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Database extends Queryable {
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** PostgreSQL running inside this process. Nothing to install, one process at a time. */
export async function openEmbedded(dataDir?: string): Promise<Database> {
  if (dataDir) await mkdir(dataDir, { recursive: true });
  const db = await PGlite.create(dataDir);
  const wrap = (source: PGlite | Transaction): Queryable => ({
    query: async <T extends Row>(sql: string, params: unknown[] = []) =>
      (await source.query<T>(sql, params)).rows,
  });
  return {
    ...wrap(db),
    transaction: (work) => db.transaction((tx) => work(wrap(tx))),
    close: () => db.close(),
  };
}

/** A regular PostgreSQL server, for real deployments. */
export function openPostgres(connectionString: string): Database {
  const pool = new pg.Pool({ connectionString, max: 10 });
  const wrap = (source: pg.Pool | pg.PoolClient): Queryable => ({
    query: async <T extends Row>(sql: string, params: unknown[] = []) =>
      (await source.query<T>(sql, params)).rows,
  });
  return {
    ...wrap(pool),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE users (
      id UUID PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL
    )`,
    `CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at BIGINT NOT NULL
    )`,
    `CREATE TABLE channels (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      position INT NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE channel_members (
      channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (channel_id, user_id)
    )`,
    `CREATE TABLE messages (
      id UUID PRIMARY KEY,
      channel_id UUID NOT NULL REFERENCES channels(id),
      author_id UUID NOT NULL REFERENCES users(id),
      body TEXT NOT NULL,
      sent_at BIGINT NOT NULL
    )`,
    `CREATE TABLE tasks (
      id UUID PRIMARY KEY,
      channel_id UUID NOT NULL REFERENCES channels(id),
      source_message_id UUID REFERENCES messages(id),
      created_by UUID NOT NULL REFERENCES users(id),
      created_at BIGINT NOT NULL,
      fields JSONB NOT NULL
    )`,
    `CREATE TABLE suggestions (
      id UUID PRIMARY KEY,
      channel_id UUID NOT NULL REFERENCES channels(id),
      message_id UUID NOT NULL UNIQUE REFERENCES messages(id),
      title TEXT NOT NULL,
      assignee_id UUID REFERENCES users(id),
      due_date TEXT,
      state TEXT NOT NULL CHECK (state IN ('open', 'accepted', 'dismissed'))
    )`,
    `CREATE TABLE events (
      seq BIGSERIAL PRIMARY KEY,
      channel_id UUID NOT NULL REFERENCES channels(id),
      kind TEXT NOT NULL,
      payload JSONB NOT NULL
    )`,
    `CREATE INDEX events_by_channel ON events (channel_id, seq)`,
    `CREATE TABLE applied_ops (
      op_id UUID PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id)
    )`,
  ],
];

export async function migrate(db: Database): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_version (version INT NOT NULL)');
  const [row] = await db.query<{ version: number | null }>(
    'SELECT MAX(version) AS version FROM schema_version',
  );
  for (let version = row?.version ?? 0; version < MIGRATIONS.length; version += 1) {
    await db.transaction(async (tx) => {
      for (const statement of MIGRATIONS[version]!) await tx.query(statement);
      await tx.query('INSERT INTO schema_version (version) VALUES ($1)', [version + 1]);
    });
  }
}
