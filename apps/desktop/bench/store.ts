/** Measures the local database with a long conversation: npm run bench -w @sambung/desktop */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerEvent } from '@sambung/shared';
import { LocalStore } from '../src/main/localStore.js';

const COUNT = 100_000;
const PAGE = 500;
const RUNS = 200;
const TOPICS = ['invoice', 'refund', 'password reset', 'export', 'dark mode', 'login', 'receipt'];

const channelId = randomUUID();
const [me, other] = [randomUUID(), randomUUID()];
const directory = mkdtempSync(join(tmpdir(), 'sambung-bench-'));
const store = new LocalStore(join(directory, 'bench.db'));
store.saveDirectory({
  users: [],
  channels: [{ id: channelId, name: 'Support', topic: '', memberIds: [me, other] }],
});

function measure(label: string, work: (run: number) => unknown): void {
  const times = Array.from({ length: RUNS }, (_, run) => {
    const start = performance.now();
    work(run);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  const at = (share: number) => times[Math.floor(RUNS * share)]!.toFixed(2);
  console.log(`${label}: median ${at(0.5)} ms, 95th percentile ${at(0.95)} ms`);
}

const started = performance.now();
for (let offset = 0; offset < COUNT; offset += PAGE) {
  store.applyEvents(
    Array.from({ length: PAGE }, (_, index): ServerEvent => {
      const n = offset + index;
      return {
        kind: 'message',
        seq: n + 1,
        message: {
          id: randomUUID(),
          channelId,
          authorId: other,
          body: `Ticket ${n + 1}: a customer wrote in about ${TOPICS[n % TOPICS.length]}.`,
          sentAt: n * 60_000,
        },
      };
    }),
  );
}
console.log(`${COUNT} messages, Node ${process.versions.node}, ${cpus()[0]?.model}`);
console.log(`Saving all of them: ${((performance.now() - started) / 1000).toFixed(1)} s`);
measure('Open the conversation', () => store.latestPage(channelId));
measure('Load an older page', (run) => store.pageBefore(channelId, (run + 1) * 400));
measure('Search a common word', () => store.search('customer'));
measure('Search a ticket number', (run) => store.search(`ticket ${run * 431 + 1}`));
measure('Count unread messages', () => store.unreadCounts(me));

store.close();
rmSync(directory, { recursive: true });
