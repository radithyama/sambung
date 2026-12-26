import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { taskValues, type User } from '@sambung/shared';
import { RuleExtractor } from '../../server/src/agent/ruleExtractor.js';
import { createApp, listeningUrl } from '../../server/src/app.js';
import { migrate, openEmbedded, type Database } from '../../server/src/db.js';
import { DEMO_CHANNELS, seedDemo } from '../../server/src/demo.js';
import { LocalStore } from '../src/main/localStore.js';
import { WorkspaceSession } from '../src/main/workspaceSession.js';

const CHANNEL = DEMO_CHANNELS[0].id;
const PASSWORD = 'test-password';

let db: Database;
let app: FastifyInstance;
const sessions: WorkspaceSession[] = [];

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
});

afterEach(async () => {
  sessions.splice(0).forEach((session) => session.close());
  await app.close();
  await db.close();
});

async function signIn(username: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/login',
    payload: { username, password: PASSWORD },
  });
  const { token, user } = response.json<{ token: string; user: User }>();
  const onNewMessages = vi.fn();
  const session = new WorkspaceSession({
    user,
    token,
    serverUrl: listeningUrl(app),
    store: new LocalStore(':memory:'),
    workOffline: false,
    emit: () => undefined,
    onNewMessages,
    onExpired: () => undefined,
  });
  sessions.push(session);
  session.start();
  await settled(session);
  return { session, user, onNewMessages };
}

const settled = (session: WorkspaceSession) =>
  vi.waitFor(
    () => expect(session.connection).toEqual({ state: 'online', unsent: 0, catchingUp: false }),
    5000,
  );

const bodies = (session: WorkspaceSession) =>
  session.listMessages({ channelId: CHANNEL }).messages.map((message) => message.body);

const newTask = (title: string) => ({
  channelId: CHANNEL,
  title,
  assigneeId: null,
  dueDate: null,
  sourceMessageId: null,
  suggestionId: null,
});

describe('working offline', () => {
  it('keeps messages written offline and delivers them once, in order', async () => {
    const sari = await signIn('sari');
    const budi = await signIn('budi');
    budi.session.setWorkOffline(true);
    budi.session.sendMessage({ channelId: CHANNEL, body: 'Offline one' });
    budi.session.sendMessage({ channelId: CHANNEL, body: 'Offline two' });
    sari.session.sendMessage({ channelId: CHANNEL, body: 'Meanwhile online' });
    expect(budi.session.connection).toMatchObject({ state: 'paused', unsent: 2 });
    expect(bodies(budi.session).slice(-2)).toEqual(['Offline one', 'Offline two']);

    await settled(sari.session);
    budi.session.setWorkOffline(false);
    await settled(budi.session);
    const expected = ['Meanwhile online', 'Offline one', 'Offline two'];
    await vi.waitFor(() => {
      expect(bodies(sari.session).slice(-3)).toEqual(expected);
      expect(bodies(budi.session).slice(-3)).toEqual(expected);
    });
  });

  it('merges edits that two people made to the same task while apart', async () => {
    const sari = await signIn('sari');
    const budi = await signIn('budi');
    sari.session.createTask(newTask('Prepare the demo'));
    await vi.waitFor(() => expect(budi.session.workspace.tasks).toHaveLength(1));
    const taskId = budi.session.workspace.tasks[0]!.id;

    budi.session.setWorkOffline(true);
    budi.session.updateTask({ taskId, patch: { dueDate: '2027-01-15' } });
    sari.session.updateTask({ taskId, patch: { title: 'Prepare the client demo' } });
    await settled(sari.session);
    budi.session.setWorkOffline(false);

    await vi.waitFor(() => {
      for (const { session } of [sari, budi]) {
        expect(taskValues(session.workspace.tasks[0]!)).toMatchObject({
          title: 'Prepare the client demo',
          dueDate: '2027-01-15',
        });
      }
    });
  });

  it('counts unread messages and announces only new ones', async () => {
    const sari = await signIn('sari');
    const budi = await signIn('budi');
    expect(budi.session.workspace.unread[CHANNEL]).toBe(0);
    expect(budi.onNewMessages).not.toHaveBeenCalled();

    sari.session.sendMessage({ channelId: CHANNEL, body: 'Anyone here?' });
    await vi.waitFor(() => expect(budi.onNewMessages).toHaveBeenCalledOnce());
    expect(budi.session.workspace.unread[CHANNEL]).toBe(1);
    budi.session.markRead(CHANNEL);
    expect(budi.session.workspace.unread[CHANNEL]).toBe(0);
  });
});

describe('refused messages', () => {
  it('keeps the text, and lets the person retry or remove it', async () => {
    const budi = await signIn('budi');
    await db.query('DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2', [
      CHANNEL,
      budi.user.id,
    ]);
    budi.session.sendMessage({ channelId: CHANNEL, body: 'Will be refused' });
    const last = () => budi.session.listMessages({ channelId: CHANNEL }).messages.at(-1)!;
    await vi.waitFor(() => expect(last().status).toBe('failed'));
    expect(budi.session.connection.unsent).toBe(0);

    await db.query('INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2)', [
      CHANNEL,
      budi.user.id,
    ]);
    budi.session.retryMessage(last().id);
    await vi.waitFor(() => expect(last().status).toBe('sent'));
    expect(last().body).toBe('Will be refused');
    budi.session.discardMessage(last().id);
    expect(last().body).toBe('Will be refused');
  });
});

describe('LocalStore', () => {
  const fill = (store: LocalStore, count: number) =>
    store.applyEvents(
      Array.from({ length: count }, (_, i) => ({
        kind: 'message' as const,
        seq: i + 1,
        message: {
          id: randomUUID(),
          channelId: CHANNEL,
          authorId: randomUUID(),
          body: `Message ${i + 1} about ${i % 2 ? 'café' : 'invoices'}`,
          sentAt: i,
        },
      })),
    );

  it('pages through a conversation in both directions without gaps', () => {
    const store = new LocalStore(':memory:');
    fill(store, 150);
    const latest = store.latestPage(CHANNEL);
    expect(latest).toMatchObject({ hasOlder: true, hasNewer: false });
    expect(latest.messages.map((m) => m.position)).toEqual(
      Array.from({ length: 60 }, (_, i) => 91 + i),
    );
    expect(store.pageBefore(CHANNEL, 91).messages.at(-1)?.position).toBe(90);
    expect([...store.conversation(CHANNEL)]).toHaveLength(150);

    const target = store.pageBefore(CHANNEL, 76).messages.at(-1)!;
    const around = store.pageAround(CHANNEL, target.id);
    expect(around.messages[60]?.id).toBe(target.id);
    expect(around).toMatchObject({ hasOlder: true, hasNewer: true });
    store.close();
  });

  it('finds words while typing, ignoring accents and search syntax', () => {
    const store = new LocalStore(':memory:');
    fill(store, 4);
    expect(store.search('cafe')).toHaveLength(2);
    expect(store.search('INVOI')).toHaveLength(2);
    expect(store.search('invoi')[0]?.parts[1]).toBe('invoices');
    expect(store.search('" OR *')).toEqual([]);
    expect(store.search('   ')).toEqual([]);
    store.close();
  });
});
