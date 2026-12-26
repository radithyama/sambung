/** Adds a long conversation to the demo workspace: npm run seed:history -- 100000 */
import { join } from 'node:path';
import { loadConfig } from './config.js';
import { migrate, openEmbedded, openPostgres } from './db.js';
import { DEMO_CHANNELS, DEMO_USERS, seedDemo } from './demo.js';

const BATCH = 5000;
const count = Number(process.argv[2] ?? 100_000);
if (!Number.isInteger(count) || count < 1) throw new Error('Give a whole number of messages.');

const config = loadConfig();
if (!config.demoPassword) throw new Error('This only runs in demo mode.');
const db = config.databaseUrl
  ? openPostgres(config.databaseUrl)
  : await openEmbedded(join(config.dataDir, 'postgres'));
await migrate(db);
await seedDemo(db, config.demoPassword);

const TOPICS = ['invoice', 'refund', 'password reset', 'export', 'dark mode', 'login', 'receipt'];
const start = Date.now() - count * 60_000;
for (let offset = 0; offset < count; offset += BATCH) {
  const batch = Array.from({ length: Math.min(BATCH, count - offset) }, (_, index) => {
    const n = offset + index;
    return {
      id: crypto.randomUUID(),
      channelId: DEMO_CHANNELS[1].id,
      authorId: DEMO_USERS[n % DEMO_USERS.length]!.id,
      body: `Ticket ${n + 1}: a customer wrote in about ${TOPICS[n % TOPICS.length]}.`,
      sentAt: start + n * 60_000,
    };
  });
  const json = JSON.stringify(batch);
  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO messages (id, channel_id, author_id, body, sent_at)
       SELECT (m->>'id')::uuid, (m->>'channelId')::uuid, (m->>'authorId')::uuid, m->>'body',
              (m->>'sentAt')::bigint
       FROM jsonb_array_elements($1::jsonb) AS m`,
      [json],
    );
    await tx.query(
      `INSERT INTO events (channel_id, kind, payload)
       SELECT (m->>'channelId')::uuid, 'message', m
       FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(m, position) ORDER BY position`,
      [json],
    );
  });
  console.log(`${offset + batch.length} of ${count}`);
}
await db.close();
