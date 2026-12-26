import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CloseCode, createRegisters, HybridClock, type Operation } from '@sambung/shared';
import { RuleExtractor } from '../src/agent/ruleExtractor.js';
import { createApp, listeningUrl } from '../src/app.js';
import { migrate, openEmbedded, type Database } from '../src/db.js';
import { DEMO_CHANNELS, DEMO_USERS, seedDemo } from '../src/demo.js';
import { TestClient } from './client.js';

const PASSWORD = 'test-password';
const BUDI = DEMO_USERS[1];
const CHANNEL = DEMO_CHANNELS[0].id;

let db: Database;
let app: FastifyInstance;
let url: string;

beforeEach(async () => {
  db = await openEmbedded();
  await migrate(db);
  await seedDemo(db, PASSWORD);
  app = await createApp({
    db,
    extractor: new RuleExtractor(),
    demoPassword: PASSWORD,
    logLevel: 'silent',
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  url = listeningUrl(app);
});

afterEach(async () => {
  await app.close();
  await db.close();
});

async function login(username: string, password = PASSWORD): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/login',
    payload: { username, password },
  });
  return response.json<{ token: string }>().token;
}

const message = (body: string, channelId: string = CHANNEL): Operation => ({
  kind: 'message.create',
  opId: randomUUID(),
  message: { id: randomUUID(), channelId, body, sentAt: Date.now(), utcOffsetMinutes: 420 },
});

const task = (overrides: { wall?: number; title?: string; id?: string } = {}): Operation => ({
  kind: 'task.put',
  opId: randomUUID(),
  task: {
    id: overrides.id ?? randomUUID(),
    channelId: CHANNEL,
    sourceMessageId: null,
    createdAt: Date.now(),
    fields: createRegisters(
      {
        title: overrides.title ?? 'Book the room',
        assigneeId: null,
        dueDate: null,
        status: 'open',
        deleted: false,
      },
      new HybridClock(randomUUID(), () => overrides.wall ?? Date.now()).tick(),
    ),
  },
});

describe('signing in', () => {
  it('rejects a wrong password and an unknown user in the same way', async () => {
    const attempts = await Promise.all(
      [
        { username: 'sari', password: 'wrong' },
        { username: 'nobody', password: 'wrong' },
      ].map((payload) => app.inject({ method: 'POST', url: '/v1/login', payload })),
    );
    expect(attempts.map((r) => [r.statusCode, r.json<unknown>()])).toEqual([
      [401, { error: 'invalid_credentials' }],
      [401, { error: 'invalid_credentials' }],
    ]);
  });

  it('limits repeated attempts', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const payload = { username: 'sari', password: 'wrong' };
      codes.push((await app.inject({ method: 'POST', url: '/v1/login', payload })).statusCode);
    }
    expect(codes.at(-1)).toBe(429);
  });

  it('closes the socket for an invalid token, and after signing out', async () => {
    const token = await login('sari');
    await app.inject({
      method: 'POST',
      url: '/v1/logout',
      headers: { authorization: `Bearer ${token}` },
    });
    for (const bad of ['made-up', token]) {
      const client = await TestClient.open(url);
      client.send({ type: 'hello', version: 1, token: bad, cursor: 0 });
      await client.until(() => client.closeCode !== null);
      expect(client.closeCode).toBe(CloseCode.unauthorized);
    }
  });

  it('refuses connections that come from a web page', async () => {
    const socket = new WebSocket(`${url.replace('http', 'ws')}/v1/socket`, {
      origin: 'https://example.com',
    });
    await expect(
      new Promise((_, reject) => {
        socket.on('error', reject);
      }),
    ).rejects.toThrow('403');
  });
});

describe('messages', () => {
  it('delivers a message to everyone in the channel', async () => {
    const sari = await TestClient.signIn(url, await login('sari'));
    const budi = await TestClient.signIn(url, await login('budi'));
    await sari.push(message('Hello there'));
    const arrived = () =>
      budi.events.some((e) => e.kind === 'message' && e.message.body === 'Hello there');
    await budi.until(arrived);
    expect(arrived()).toBe(true);
  });

  it('stores a message once when the same operation is sent again', async () => {
    const client = await TestClient.signIn(url, await login('sari'));
    const op = message('Only once');
    expect(await client.push(op, op)).toEqual([
      { opId: op.opId, ok: true },
      { opId: op.opId, ok: true },
    ]);
    await client.push(op);
    const later = await TestClient.signIn(url, await login('sari'));
    const copies = later.events.filter(
      (e) => e.kind === 'message' && e.message.body === 'Only once',
    );
    expect(copies).toHaveLength(1);
  });

  it('sends only what was missed when a client reconnects', async () => {
    const token = await login('sari');
    const first = await TestClient.signIn(url, token);
    const cursor = first.events.at(-1)!.seq;
    first.close();
    const budi = await TestClient.signIn(url, await login('budi'));
    await budi.push(message('One'), message('Two'));

    const again = await TestClient.signIn(url, token, cursor);
    expect(again.events.map((e) => (e.kind === 'message' ? e.message.body : e.kind))).toEqual([
      'One',
      'Two',
    ]);
  });

  it('keeps every event in order when many clients write at once', async () => {
    const reader = await TestClient.signIn(url, await login('budi'));
    const before = reader.events.length;
    const token = await login('sari');
    const writers = await Promise.all([1, 2, 3, 4].map(() => TestClient.signIn(url, token)));
    await Promise.all(
      writers.map((w, n) => w.push(...Array.from({ length: 25 }, (_, i) => message(`${n}.${i}`)))),
    );
    await reader.until(() => reader.events.length >= before + 100);
    const seqs = reader.events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
  });
});

describe('permissions', () => {
  it('hides a channel from people who are not in it, and refuses their writes', async () => {
    await db.query('DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2', [
      CHANNEL,
      BUDI.id,
    ]);
    const budi = await TestClient.signIn(url, await login('budi'));
    expect(budi.events.some((e) => e.kind === 'message' && e.message.channelId === CHANNEL)).toBe(
      false,
    );
    const results = await budi.push(message('Let me in'), task());
    expect(results.map((r) => r.error)).toEqual(['forbidden', 'forbidden']);
  });
});

describe('tasks', () => {
  it('refuses timestamps far in the future, which would win every merge', async () => {
    const client = await TestClient.signIn(url, await login('sari'));
    const [result] = await client.push(task({ wall: Date.now() + 3_600_000 }));
    expect(result?.error).toBe('clock_skew');
  });

  it('keeps the newer edit when an older one arrives late', async () => {
    const client = await TestClient.signIn(url, await login('sari'));
    const id = randomUUID();
    const now = Date.now();
    await client.push(
      task({ id, wall: now, title: 'Newer' }),
      task({ id, wall: now - 5000, title: 'Older' }),
    );
    await client.until(() => client.events.filter((e) => e.kind === 'task').length === 2);
    const last = client.events.at(-1);
    expect(last?.kind === 'task' && last.task.fields.title.value).toBe('Newer');
  });
});

describe('task suggestions', () => {
  it('suggests a task, and accepting it twice creates a single task', async () => {
    const sari = await TestClient.signIn(url, await login('sari'));
    const budi = await TestClient.signIn(url, await login('budi'));
    await budi.push(message("I'll send the report by Friday"));
    const find = (client: TestClient) => client.events.find((e) => e.kind === 'suggestion');
    await Promise.all([sari, budi].map((client) => client.until(() => !!find(client))));
    const event = find(sari);
    if (event?.kind !== 'suggestion') throw new Error('No suggestion');
    expect(event.suggestion).toMatchObject({ title: 'Send the report', assigneeId: BUDI.id });

    await Promise.all([
      sari.push(task({ id: event.suggestion.id, title: 'From Sari' })),
      budi.push(task({ id: event.suggestion.id, title: 'From Budi' })),
    ]);
    const rows = await db.query('SELECT id FROM tasks');
    expect(rows).toHaveLength(1);
    const [stored] = await db.query('SELECT state FROM suggestions');
    expect(stored?.['state']).toBe('accepted');
  });

  it('keeps chat working when the task finder fails', async () => {
    const broken = await createApp({
      db,
      extractor: { name: 'broken', extract: () => Promise.reject(new Error('down')) },
      demoPassword: PASSWORD,
      logLevel: 'silent',
    });
    await broken.listen({ host: '127.0.0.1', port: 0 });
    const client = await TestClient.signIn(listeningUrl(broken), await login('sari'));
    const [first] = await client.push(message('Please send the file today'));
    const [second] = await client.push(message('Still here and talking'));
    expect([first?.ok, second?.ok]).toEqual([true, true]);
    await broken.close();
  });
});
