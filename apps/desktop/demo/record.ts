/** Plays a short sprint conversation in two real windows and films the Windows desktop. */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  _electron,
  expect,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { RuleExtractor } from '../../server/src/agent/ruleExtractor.js';
import { createApp } from '../../server/src/app.js';
import { migrate, openEmbedded, type Database } from '../../server/src/db.js';
import { DEMO_CHANNELS, DEMO_USERS, seedDemo } from '../../server/src/demo.js';
import { TestClient } from '../../server/test/client.js';

const PASSWORD = 'sambung-demo';
const OUT = join(import.meta.dirname, 'output');
const WINDOW_HEIGHT = 936;
const [SARI, BUDI, MAYA] = DEMO_USERS;
const [SPRINT, SUPPORT, LUNCH] = DEMO_CHANNELS;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function seedSprint(db: Database): Promise<void> {
  await seedDemo(db, PASSWORD);
  await db.query('DELETE FROM events');
  await db.query('DELETE FROM messages');
  const channels = [
    [SPRINT.id, 'Sprint 14', 'New checkout, ends on Friday'],
    [SUPPORT.id, 'Customer support', 'Questions and problems from customers'],
    [LUNCH.id, 'Team lunch', ''],
  ];
  for (const values of channels) {
    await db.query('UPDATE channels SET name = $2, topic = $3 WHERE id = $1', values);
  }
  const history: [string, string, number, string][] = [
    [SUPPORT.id, MAYA.id, 95, 'Two customers asked how to download their invoices.'],
    [SUPPORT.id, BUDI.id, 90, 'It is under Billing. We should make that easier to find.'],
    [LUNCH.id, MAYA.id, 60, 'Soto ayam at 12?'],
    [SPRINT.id, SARI.id, 34, 'Good morning team! Day 3 of the sprint. How is everyone doing?'],
    [SPRINT.id, MAYA.id, 31, 'The new checkout screens are done. Collecting feedback today.'],
    [SPRINT.id, SARI.id, 29, 'They look great, Maya. Much clearer than before.'],
  ];
  for (const [channelId, authorId, minutesAgo, body] of history) {
    const message = {
      id: randomUUID(),
      channelId,
      authorId,
      body,
      sentAt: Date.now() - minutesAgo * 60_000,
    };
    await db.query(
      'INSERT INTO messages (id, channel_id, author_id, body, sent_at) VALUES ($1, $2, $3, $4, $5)',
      [message.id, channelId, authorId, body, message.sentAt],
    );
    await db.query(
      `INSERT INTO events (channel_id, kind, payload) VALUES ($1, 'message', $2::jsonb)`,
      [channelId, JSON.stringify(message)],
    );
  }
}

/** Test machines hide the pointer, so its path is saved and drawn in afterwards. */
const moves: { at: number; x: number; y: number }[] = [];
let start = Date.now();

const mouse = spawn(
  'powershell',
  ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'mouse.ps1')],
  { stdio: ['pipe', 'pipe', 'inherit'] },
);
const mouseReplies = createInterface(mouse.stdout);

class Teammate {
  private constructor(
    readonly page: Page,
    private readonly app: ElectronApplication,
  ) {}

  static async open(name: string, dataDir: string, x: number): Promise<Teammate> {
    const app = await _electron.launch({
      colorScheme: null,
      args: [join(import.meta.dirname, '..'), `--profile=${name.toLowerCase()}`, '--lang=en-US'],
      env: { ...(process.env as Record<string, string>), SAMBUNG_DATA_DIR: dataDir },
    });
    const page = await app.firstWindow();
    await app.evaluate(
      ({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0]!.setBounds(bounds),
      { x: x - 7, y: 0, width: 974, height: WINDOW_HEIGHT },
    );
    await page.getByRole('button', { name }).click();
    await page.getByText('Connected', { exact: true }).waitFor();
    return new Teammate(page, app);
  }

  /** Clicks with the real mouse, so the recording shows what a person would do. */
  async click(target: Locator): Promise<void> {
    await target.waitFor();
    const box = await target.boundingBox();
    if (!box) throw new Error('Nothing to click');
    const content = await this.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.getContentBounds(),
    );
    const x = Math.round(content.x + box.x + box.width / 2);
    const y = Math.round(content.y + box.y + box.height / 2);
    moves.push({ at: (Date.now() - start) / 1000, x, y });
    mouse.stdin.write(`${x} ${y}\n`);
    await once(mouseReplies, 'line');
    await pause(150);
  }

  async type(text: string): Promise<void> {
    await this.page.keyboard.type(text, { delay: 48 });
    await pause(350);
  }

  async say(text: string): Promise<void> {
    await this.click(this.page.locator('#composer'));
    await this.type(text);
    await this.page.keyboard.press('Enter');
  }

  button(name: string | RegExp): Locator {
    return this.page.getByRole('button', { name, exact: typeof name === 'string' });
  }

  close(): Promise<void> {
    return this.app.close();
  }
}

mkdirSync(OUT, { recursive: true });
const db = await openEmbedded();
await migrate(db);
await seedSprint(db);
const server = await createApp({
  db,
  extractor: new RuleExtractor(),
  demoPassword: PASSWORD,
  logLevel: 'silent',
});
await server.listen({ host: '127.0.0.1', port: 8787 });

const response = await server.inject({
  method: 'POST',
  url: '/v1/login',
  payload: { username: 'maya', password: PASSWORD },
});
const maya = await TestClient.signIn(
  'http://127.0.0.1:8787',
  response.json<{ token: string }>().token,
);

const dataDir = mkdtempSync(join(tmpdir(), 'sambung-demo-'));
const sari = await Teammate.open('Sari Wulandari'.split(' ')[0]!, dataDir, 0);
const budi = await Teammate.open('Budi Santoso'.split(' ')[0]!, dataDir, 960);
await pause(1500);

const film = spawn(
  'ffmpeg',
  // prettier-ignore
  ['-y', '-loglevel', 'error', '-stats', '-f', 'gdigrab', '-framerate', '30', '-draw_mouse', '1',
   '-i', 'desktop', '-c:v', 'libx264', '-preset', 'superfast', '-crf', '19',
   '-pix_fmt', 'yuv420p', join(OUT, 'raw.mp4')],
  { stdio: ['pipe', 'inherit', 'pipe'] },
);
await once(film.stderr, 'data');
film.stderr.resume();
start = Date.now();
const captions: { at: number; text: string }[] = [];
const caption = (text: string) => {
  captions.push({ at: (Date.now() - start) / 1000, text });
  console.log(captions.at(-1));
};

try {
  caption('A sprint check-in. Sari (left) leads the sprint. Budi (right) is the developer.');
  await pause(2500);
  await budi.say('Morning! The payment step passed all its tests.');
  await pause(1200);

  await sari.say('Great work! Budi, please prepare the sprint demo by Wednesday');
  const suggestion = budi.page.getByRole('region', { name: 'Suggested task' });
  await suggestion.waitFor();
  caption('Sambung spots the task, who it is for and when it is due.');
  await pause(3200);
  caption('Nothing is created until someone accepts.');
  await budi.click(suggestion.getByRole('button', { name: 'Create task' }));
  await pause(2600);

  caption('Budi gets on a train and loses his connection. He keeps working.');
  await budi.click(budi.button('Work offline'));
  await pause(900);
  await budi.say('On the train now, the signal comes and goes');
  await pause(700);
  await maya.push({
    kind: 'message.create',
    opId: randomUUID(),
    message: {
      id: randomUUID(),
      channelId: SPRINT.id,
      body: 'The icons for the checkout page are ready.',
      sentAt: Date.now(),
      utcOffsetMinutes: 420,
    },
  });
  await pause(1800);

  caption('Offline, Budi moves the deadline to Tuesday.');
  await budi.click(budi.button(/^Task: /));
  const due = budi.page.getByLabel('When is it due?');
  await pause(500);
  const current = new Date(`${await due.inputValue()}T00:00:00Z`);
  const earlier = new Date(current.getTime() - 86_400_000).toISOString().slice(0, 10);
  await budi.click(due);
  await due.fill(earlier);
  await pause(900);
  await budi.click(budi.button('Save task'));
  await pause(900);

  caption('At the same time, Sari renames the same task.');
  await sari.click(sari.button(/^Task: /));
  await pause(500);
  const title = sari.page.getByLabel('What needs doing?');
  await sari.click(title);
  await sari.page.keyboard.press('End');
  await sari.type(' for the client');
  await sari.click(sari.button('Save task'));
  await pause(1200);

  caption('Back online: his message arrives, and both changes to the task survive.');
  await budi.click(budi.button('Go online'));
  await expect(sari.page.getByRole('article').getByText('On the train now')).toBeVisible();
  await pause(1500);
  await sari.click(sari.button(/^Tasks/));
  await budi.click(budi.button(/^Tasks/));
  for (const { page } of [sari, budi]) {
    const row = page
      .getByRole('complementary', { name: 'Tasks' })
      .getByRole('button', { name: /^Prepare the sprint demo for the client/ });
    await expect(row).toContainText('Tue');
  }
  await pause(4200);
  await sari.click(sari.button('Close'));
  await budi.click(budi.button('Close'));

  caption('It understands Indonesian too.');
  await sari.say('Saya akan kirim laporan sprint besok');
  await sari.page.getByRole('region', { name: 'Suggested task' }).waitFor();
  await pause(1500);
  await sari.click(sari.button('Create task'));
  await pause(1800);

  caption('Search every message instantly, even offline.');
  await sari.click(sari.button(/^Search/));
  await pause(400);
  await sari.type('invoice');
  await pause(1300);
  await sari.click(sari.page.getByRole('dialog').getByRole('button', { name: /invoices/ }));
  await pause(2200);

  caption('Made for everyone: language, dark mode and text size.');
  await budi.click(budi.button('Settings'));
  await pause(500);
  await budi.page.getByLabel('Language').selectOption('id');
  await pause(1300);
  await budi.click(budi.page.getByLabel('Gelap'));
  await pause(1300);
  await budi.click(budi.page.getByLabel('Besar', { exact: true }));
  await pause(1300);
  await budi.page.keyboard.press('Escape');
  await pause(3500);
} catch (error) {
  await sari.page.screenshot({ path: join(OUT, 'sari-error.png') });
  await budi.page.screenshot({ path: join(OUT, 'budi-error.png') });
  console.error(error);
  process.exitCode = 1;
} finally {
  const end = (Date.now() - start) / 1000;
  film.stdin.end('q');
  await once(film, 'close');
  writeFileSync(join(OUT, 'captions.json'), JSON.stringify({ end, captions, moves }, null, 2));
  mouse.stdin.end();
  maya.close();
  await sari.close();
  await budi.close();
  await server.close();
  await db.close();
}
process.exit();
