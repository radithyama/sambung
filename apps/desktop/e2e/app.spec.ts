import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, send, tasksPanel, test } from './fixtures.js';

test('two people chat, with typing shown and messages delivered', async ({ signIn }) => {
  const sari = await signIn('sari');
  const budi = await signIn('budi');
  await budi.page.getByRole('textbox', { name: /^Message / }).pressSequentially('Hel');
  await expect(sari.page.getByText('Budi is typing…')).toBeVisible();
  await send(budi.page, 'Hello from Budi');
  await expect(sari.page.getByRole('article').getByText('Hello from Budi')).toBeVisible();
});

test('work done offline survives a restart and merges on reconnecting', async ({
  signIn,
  launch,
}) => {
  const sari = await signIn('sari');
  await send(sari.page, 'Budi, please prepare the demo by Friday');
  const suggestion = sari.page.getByRole('region', { name: 'Suggested task' });
  await suggestion.getByRole('button', { name: 'Create task' }).click();
  await expect(suggestion).toBeHidden();

  let budi = await signIn('budi');
  await budi.page.getByRole('button', { name: 'Work offline' }).click();
  await send(budi.page, 'Written on a train');
  await expect(budi.page.getByText('Waiting to be sent', { exact: true })).toBeVisible();
  await tasksPanel(budi.page)
    .getByRole('button', { name: /^Prepare the demo/ })
    .click();
  await budi.page.getByLabel('When is it due?').fill('2030-05-20');
  await budi.page.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(budi.page.getByText('2 changes waiting to be sent')).toBeVisible();

  await budi.app.close();
  budi = await launch('budi');
  await expect(budi.page.getByText('2 changes waiting to be sent')).toBeVisible();

  // Meanwhile, somebody else changes another part of the same task.
  await tasksPanel(sari.page)
    .getByRole('button', { name: /^Prepare the demo/ })
    .click();
  await sari.page.getByLabel('What needs doing?').fill('Prepare the client demo');
  await sari.page.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(sari.page.getByText('Written on a train')).toHaveCount(0);

  await budi.page.getByRole('button', { name: 'Go online' }).click();
  await expect(sari.page.getByRole('article').getByText('Written on a train')).toHaveCount(1);
  for (const { page } of [sari, budi]) {
    const row = tasksPanel(page).getByRole('button', { name: /^Prepare the client demo/ });
    await expect(row).toContainText('May 20, 2030');
  }
});

test('search opens an older message in another channel', async ({ signIn }) => {
  const { page } = await signIn('maya');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('invoi');
  const result = page.getByRole('button', { name: /export their invoices/ });
  await expect(result).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(result).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Customer support', level: 1 })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'invoices' })).toBeFocused();
});

test('a link opens its message in the app that is already running', async ({ signIn }) => {
  const { app, page } = await signIn('sari');
  const article = page.getByRole('article').filter({ hasText: 'Load test finished' });
  await article.hover();
  await article.getByRole('button', { name: 'Copy link to this message' }).click();
  await expect(page.getByText('Link copied')).toBeVisible();
  const link = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(link).toMatch(/^sambung:\/\/message\/[0-9a-f-]{36}$/);

  await page.getByRole('button', { name: 'Lunch plans' }).click();
  await app.evaluate(({ app: electronApp }, url) => {
    electronApp.emit('second-instance', {}, ['Sambung.exe', url]);
  }, link);
  await expect(page.getByRole('heading', { name: 'Product launch', level: 1 })).toBeVisible();
  await expect(article).toBeFocused();
});

test('in a narrow window the task list makes room, and tasks open from their message', async ({
  signIn,
}) => {
  const { page } = await signIn('sari');
  await page.setViewportSize({ width: 960, height: 800 });
  await expect(tasksPanel(page)).toBeHidden();
  await send(page, 'I will send the slides tomorrow');
  await page.getByRole('button', { name: 'Create task' }).click();
  await page.getByRole('button', { name: 'Task: Send the slides' }).click();
  await expect(page.getByLabel('What needs doing?')).toBeFocused();
  await page.getByLabel('What needs doing?').fill('Send the new slides');
  await page.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Task: Send the new slides' })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(tasksPanel(page)).toBeVisible();
});

test('settings change language, size and theme, and are remembered', async ({ signIn, launch }) => {
  const first = await signIn('sari');
  await first.page.getByRole('button', { name: 'Settings' }).click();
  await first.page.getByLabel('Dark').check();
  await first.page.getByLabel('Large', { exact: true }).check();
  await first.page.getByLabel('Language').selectOption('id');
  await expect(first.page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
  await first.app.close();

  const { app, page } = await launch('sari');
  await expect(page.getByRole('button', { name: 'Kirim' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  const zoom = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor(),
  );
  expect(zoom).toBeCloseTo(1.15);
});

test('signing out deletes the local copy', async ({ signIn, dataDir }) => {
  const { page } = await signIn('sari');
  const databases = async () =>
    (await readdir(join(dataDir, 'Sambung-sari'))).filter((name) => name.startsWith('workspace-'));
  expect(await databases()).not.toEqual([]);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  const confirm = page.getByRole('dialog', { name: 'Sign out of Sambung?' });
  await confirm.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Sambung' })).toBeVisible();
  expect(await databases()).toEqual([]);
});

test('the page has no access to Node, other sites or other windows', async ({ signIn }) => {
  const { app, page } = await signIn('sari');
  const exposed = await page.evaluate(() => ({
    require: 'require' in window,
    process: 'process' in window,
    bridge: Object.keys(window.sambung).sort(),
  }));
  expect(exposed).toEqual({ require: false, process: false, bridge: ['invoke', 'on'] });

  const outcomes = await page.evaluate(() => {
    const outcome = (attempt: Promise<unknown>) =>
      attempt.then(
        () => 'allowed',
        () => 'blocked',
      );
    return Promise.all([
      outcome(fetch('https://example.com')),
      outcome(window.sambung.invoke('sendMessage', { channelId: 'not-an-id', body: '' })),
    ]);
  });
  expect(outcomes).toEqual(['blocked', 'blocked']);

  await page.evaluate(() => {
    window.open('file:///etc/passwd');
    window.location.href = 'https://example.com';
  });
  await page.waitForTimeout(300);
  expect(page.url()).toMatch(/^sambung-app:/);
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  expect(windows).toBe(1);
});
