import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { User } from '@sambung/shared';
import type { Database } from './db.js';

const scryptAsync = promisify<string, Buffer, number, Buffer>(scrypt);
const KEY_LENGTH = 32;
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEY_LENGTH);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = '', key = ''] = stored.split(':');
  const actual = await scryptAsync(password, Buffer.from(salt, 'hex'), KEY_LENGTH);
  return timingSafeEqual(actual, Buffer.from(key, 'hex'));
}

/** Only the hash is stored, so a leaked database does not contain usable tokens. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

type UserRow = { id: string; username: string; display_name: string; password_hash: string };

const toUser = (row: UserRow): User => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
});

export class Auth {
  /** Compared against when a username is unknown, so both cases take equally long. */
  private readonly decoyHash = hashPassword(randomBytes(16).toString('hex'));

  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  async login(username: string, password: string): Promise<{ token: string; user: User } | null> {
    const [row] = await this.db.query<UserRow>('SELECT * FROM users WHERE username = $1', [
      username,
    ]);
    const matches = await verifyPassword(password, row?.password_hash ?? (await this.decoyHash));
    if (!row || !matches) return null;

    const token = randomBytes(32).toString('base64url');
    await this.db.query('DELETE FROM sessions WHERE expires_at < $1', [this.now()]);
    await this.db.query(
      'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [hashToken(token), row.id, this.now() + SESSION_LIFETIME_MS],
    );
    return { token, user: toUser(row) };
  }

  async authenticate(token: string): Promise<User | null> {
    const [row] = await this.db.query<UserRow>(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > $2`,
      [hashToken(token), this.now()],
    );
    return row ? toUser(row) : null;
  }

  async logout(token: string): Promise<void> {
    await this.db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  }
}
