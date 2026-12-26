import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, test as base, type ElectronApplication, type Page } from '@playwright/test';
import { RuleExtractor } from '../../server/src/agent/ruleExtractor.js';
import { createApp, listeningUrl } from '../../server/src/app.js';
import { migrate, openEmbedded } from '../../server/src/db.js';
import { seedDemo } from '../../server/src/demo.js';

const PASSWORD = 'e2e-password';

export interface Running {
  app: ElectronApplication;
  page: Page;
}

interface Fixtures {
  serverUrl: string;
  dataDir: string;
  /** Starts the app for one profile, without signing in. */
  launch: (profile: string) => Promise<Running>;
  /** Starts the app and signs in as the person with that name. */
  signIn: (username: string) => Promise<Running>;
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires this form
  serverUrl: async ({}, use) => {
    const db = await openEmbedded();
    await migrate(db);
    await seedDemo(db, PASSWORD);
    const server = await createApp({
      db,
      extractor: new RuleExtractor(),
      demoPassword: PASSWORD,
      logLevel: 'silent',
    });
    await server.listen({ host: '127.0.0.1', port: 0 });
    await use(listeningUrl(server));
    await server.close();
    await db.close();
  },

  // eslint-disable-next-line no-empty-pattern -- Playwright requires this form
  dataDir: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'sambung-'));
    await use(directory);
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  launch: async ({ dataDir }, use) => {
    const running: ElectronApplication[] = [];
    await use(async (profile) => {
      const app = await _electron.launch({
        // Playwright forces light mode unless told not to.
        colorScheme: null,
        args: [
          join(import.meta.dirname, '..'),
          `--profile=${profile}`,
          '--lang=en-US',
          ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : []),
        ],
        env: { ...(process.env as Record<string, string>), SAMBUNG_DATA_DIR: dataDir },
      });
      running.push(app);
      const page = await app.firstWindow();
      // The layout depends on the width, and test machines have small screens.
      await page.setViewportSize({ width: 1280, height: 800 });
      return { app, page };
    });
    await Promise.all(running.map((app) => app.close().catch(() => undefined)));
  },

  signIn: async ({ launch, serverUrl }, use) => {
    await use(async (username) => {
      const running = await launch(username);
      const { page } = running;
      await page.getByText('Change server address').click();
      await page.getByLabel('Server address').fill(serverUrl);
      await page.getByLabel('Username').fill(username);
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByText('Connected', { exact: true }).waitFor();
      return running;
    });
  },
});

export { expect } from '@playwright/test';

export async function send(page: Page, text: string): Promise<void> {
  const box = page.getByRole('textbox', { name: /^Message / });
  await box.fill(text);
  await box.press('Enter');
}

export const tasksPanel = (page: Page) => page.getByRole('complementary', { name: 'Tasks' });
