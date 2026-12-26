import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, send, test, type Running } from './fixtures.js';

const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

async function violations(page: Page): Promise<string[]> {
  // Legacy mode, because Electron can't open the extra page that axe uses by default.
  const result = await new AxeBuilder({ page }).setLegacyMode().withTags(RULES).analyze();
  return result.violations.flatMap(({ id, nodes }) =>
    nodes.map((node) => `${id}: ${node.html} ${node.failureSummary ?? ''}`),
  );
}

async function setTheme({ app, page }: Running, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, source) => {
    nativeTheme.themeSource = source;
  }, theme);
  await page.waitForFunction(
    (dark) => window.matchMedia('(prefers-color-scheme: dark)').matches === dark,
    theme === 'dark',
  );
}

for (const theme of ['light', 'dark'] as const) {
  test(`every screen passes the WCAG 2.2 AA checks in ${theme} mode`, async ({
    launch,
    signIn,
  }) => {
    const signedOut = await launch('nobody');
    await setTheme(signedOut, theme);
    await signedOut.page.getByRole('heading', { name: 'Sign in to Sambung' }).waitFor();
    expect(await violations(signedOut.page)).toEqual([]);

    const running = await signIn('sari');
    const { page } = running;
    await setTheme(running, theme);
    await send(page, 'I will send the slides tomorrow');
    await page.getByRole('region', { name: 'Suggested task' }).waitFor();
    await page.getByRole('button', { name: 'Work offline' }).click();
    await send(page, 'Not sent yet');
    await page.getByText('Waiting to be sent', { exact: true }).waitFor();
    expect(await violations(page)).toEqual([]);

    await page.getByRole('button', { name: 'New task' }).click();
    expect(await violations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+,');
    await page.getByRole('dialog', { name: 'Settings' }).waitFor();
    expect(await violations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('load');
    await page.getByText('1 result').waitFor();
    expect(await violations(page)).toEqual([]);
  });
}

test('everything fits in a small window with the largest text', async ({ signIn }) => {
  const { app, page } = await signIn('sari');
  await page.evaluate(() => window.sambung.invoke('updateSettings', { textScale: 1.5 }));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(600, 600));
  await page.getByRole('button', { name: 'Open channel list' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Open channel list' })).toBeFocused();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole('button', { name: 'Send' })).toBeInViewport();
});
