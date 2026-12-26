import { join } from 'node:path';
import { app, BrowserWindow, screen, shell, type Rectangle } from 'electron';
import { z } from 'zod';
import { readJson, writeJson } from './files.js';
import { isAppUrl, startUrl } from './protocol.js';

const DEFAULT_SIZE = { width: 1240, height: 800 };

const stateSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  maximized: z.boolean(),
});

/** Ignores a saved position on a screen that is no longer connected. */
function visibleBounds(saved: Rectangle): Rectangle | null {
  const visible = screen.getAllDisplays().some(({ workArea }) => {
    const overlapX =
      Math.min(saved.x + saved.width, workArea.x + workArea.width) - Math.max(saved.x, workArea.x);
    const overlapY =
      Math.min(saved.y + saved.height, workArea.y + workArea.height) -
      Math.max(saved.y, workArea.y);
    return overlapX > 100 && overlapY > 100;
  });
  return visible ? saved : null;
}

export function createWindow(options: {
  statePath: string;
  title: string;
  icon: string;
  dark: boolean;
  textScale: number;
}): BrowserWindow {
  const saved = stateSchema.safeParse(readJson(options.statePath)).data;
  const window = new BrowserWindow({
    ...DEFAULT_SIZE,
    ...(saved && visibleBounds(saved)),
    minWidth: 400,
    minHeight: 480,
    show: false,
    title: options.title,
    icon: options.icon,
    autoHideMenuBar: true,
    backgroundColor: options.dark ? '#111b2b' : '#ffffff',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      zoomFactor: options.textScale,
    },
  });
  if (saved?.maximized) window.maximize();

  window.once('ready-to-show', () => window.show());
  window.on('page-title-updated', (event) => event.preventDefault());
  window.on('close', () => {
    writeJson(options.statePath, {
      ...window.getNormalBounds(),
      maximized: window.isMaximized(),
    });
  });
  void window.loadURL(startUrl());
  return window;
}

/** Applies to every page the app ever creates. */
export function restrictWebContents(): void {
  app.on('web-contents-created', (_, contents) => {
    contents.on('will-navigate', (event) => {
      if (!isAppUrl(event.url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      // Links in messages open in the browser. Other schemes could start programs.
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.session.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    contents.session.setPermissionCheckHandler(() => false);
  });
}
