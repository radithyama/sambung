import {
  loginResponseSchema,
  serverInfoSchema,
  type LoginRequest,
  type ServerInfo,
  type User,
} from '@sambung/shared';
import type { LoginResult } from '../common/api.js';

const TIMEOUT_MS = 10_000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

type FailedLogin = Extract<LoginResult, { ok: false }>;
export type LoginOutcome = { ok: true; token: string; user: User } | FailedLogin;

/** Accepts https anywhere, and plain http only for a server on this computer. */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (!url) return null;
  const secure = url.protocol === 'https:';
  const local = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  return secure || local ? url.origin : null;
}

export async function fetchServerInfo(serverUrl: string): Promise<ServerInfo | null> {
  try {
    const response = await fetch(new URL('/v1/info', serverUrl), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return serverInfoSchema.parse(await response.json());
  } catch {
    return null;
  }
}

export async function login(serverUrl: string, credentials: LoginRequest): Promise<LoginOutcome> {
  try {
    const response = await fetch(new URL('/v1/login', serverUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(credentials),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 401) return { ok: false, reason: 'credentials' };
    if (response.status === 429) return { ok: false, reason: 'too_many_attempts' };
    return { ok: true, ...loginResponseSchema.parse(await response.json()) };
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
}

/** Best effort: signing out must also work without a connection. */
export async function logout(serverUrl: string, token: string): Promise<void> {
  await fetch(new URL('/v1/logout', serverUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => undefined);
}
