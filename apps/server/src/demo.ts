import { hashPassword } from './auth.js';
import type { Database } from './db.js';

/** Invented people and channels, used only when the server runs in demo mode. */
export const DEMO_USERS = [
  { id: '0b9f3f0e-6a55-4c8e-9d63-1f5f6f3b1a01', username: 'sari', displayName: 'Sari Wulandari' },
  { id: '0b9f3f0e-6a55-4c8e-9d63-1f5f6f3b1a02', username: 'budi', displayName: 'Budi Santoso' },
  { id: '0b9f3f0e-6a55-4c8e-9d63-1f5f6f3b1a03', username: 'maya', displayName: 'Maya Chen' },
] as const;

export const DEMO_CHANNELS = [
  {
    id: '5c1c1a52-7b0a-4a39-8d0e-2f6f0b7c2b01',
    name: 'Product launch',
    topic: 'Getting the spring release out of the door',
  },
  {
    id: '5c1c1a52-7b0a-4a39-8d0e-2f6f0b7c2b02',
    name: 'Customer support',
    topic: 'Questions and problems from customers',
  },
  { id: '5c1c1a52-7b0a-4a39-8d0e-2f6f0b7c2b03', name: 'Lunch plans', topic: '' },
] as const;

const [sari, budi, maya] = DEMO_USERS;
const [launch, support, lunch] = DEMO_CHANNELS;

const HISTORY: [channelId: string, authorId: string, minutesAgo: number, body: string][] = [
  [launch.id, sari.id, 190, 'Morning! The release page is live on staging.'],
  [launch.id, maya.id, 184, 'Looks good on my phone. The signup button is easy to find now.'],
  [launch.id, budi.id, 171, 'Load test finished: 2,000 people at once and no errors.'],
  [launch.id, sari.id, 168, 'That is the number we were hoping for. Nice work, Budi.'],
  [support.id, maya.id, 95, 'Two customers asked how to export their invoices.'],
  [support.id, budi.id, 90, 'It is under Billing, then Download. We should make that clearer.'],
  [lunch.id, budi.id, 40, 'Soto ayam downstairs at 12?'],
  [lunch.id, maya.id, 38, 'Yes please.'],
];

export async function seedDemo(db: Database, password: string): Promise<void> {
  const existing = await db.query('SELECT 1 FROM users LIMIT 1');
  if (existing.length > 0) return;
  const passwordHash = await hashPassword(password);
  const now = Date.now();

  await db.transaction(async (tx) => {
    for (const user of DEMO_USERS) {
      await tx.query(
        'INSERT INTO users (id, username, display_name, password_hash) VALUES ($1, $2, $3, $4)',
        [user.id, user.username, user.displayName, passwordHash],
      );
    }
    for (const [position, channel] of DEMO_CHANNELS.entries()) {
      await tx.query('INSERT INTO channels (id, name, topic, position) VALUES ($1, $2, $3, $4)', [
        channel.id,
        channel.name,
        channel.topic,
        position,
      ]);
      for (const user of DEMO_USERS) {
        await tx.query('INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2)', [
          channel.id,
          user.id,
        ]);
      }
    }
    for (const [channelId, authorId, minutesAgo, body] of HISTORY) {
      const message = {
        id: crypto.randomUUID(),
        channelId,
        authorId,
        body,
        sentAt: now - minutesAgo * 60_000,
      };
      await tx.query(
        'INSERT INTO messages (id, channel_id, author_id, body, sent_at) VALUES ($1, $2, $3, $4, $5)',
        [message.id, channelId, authorId, body, message.sentAt],
      );
      await tx.query(
        `INSERT INTO events (channel_id, kind, payload) VALUES ($1, 'message', $2::jsonb)`,
        [channelId, JSON.stringify(message)],
      );
    }
  });
}
