import { rmSync } from 'node:fs';
import { app, safeStorage } from 'electron';
import { userSchema, type User } from '@sambung/shared';
import { z } from 'zod';
import { readJson, writeJson } from './files.js';

const fileSchema = z.object({ serverUrl: z.string(), user: userSchema, token: z.string() });

export interface Credentials {
  serverUrl: string;
  user: User;
  token: string;
}

/** Keeps the sign-in token encrypted with the operating system's own key store. */
export class CredentialStore {
  constructor(private readonly path: string) {}

  async load(): Promise<Credentials | null> {
    const saved = fileSchema.safeParse(readJson(this.path));
    if (!saved.success) return null;
    try {
      if (!(await this.canEncrypt())) return null;
      const encrypted = Buffer.from(saved.data.token, 'base64');
      const { result: token } = await safeStorage.decryptStringAsync(encrypted);
      return { ...saved.data, token };
    } catch {
      return null;
    }
  }

  /** If the token can't be protected it isn't written, and the person signs in again next time. */
  async save({ serverUrl, user, token }: Credentials): Promise<void> {
    try {
      if (!(await this.canEncrypt())) return;
      const encrypted = await safeStorage.encryptStringAsync(token);
      writeJson(this.path, { serverUrl, user, token: encrypted.toString('base64') });
    } catch (error) {
      console.warn('Could not remember the sign-in:', error);
    }
  }

  clear(): void {
    rmSync(this.path, { force: true });
  }

  private async canEncrypt(): Promise<boolean> {
    // Linux without a key store falls back to a fixed key, which protects nothing.
    // That is acceptable for development and tests, never for an installed app.
    const unprotected =
      process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text';
    if (unprotected && app.isPackaged) return false;
    return safeStorage.isAsyncEncryptionAvailable();
  }
}
