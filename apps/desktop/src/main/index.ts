import { join } from 'node:path';
import { app } from 'electron';
import { LINK_SCHEME, linkFromArguments } from './deepLink.js';
import { DesktopApp } from './desktopApp.js';
import { registerAppScheme, serveInterface } from './protocol.js';
import { restrictWebContents } from './window.js';

/** `--profile=name` runs a separate copy, with its own data and its own person signed in. */
function readProfile(args: string[]): string | null {
  const name = args.find((arg) => arg.startsWith('--profile='))?.slice('--profile='.length);
  return name && /^[a-z0-9-]{1,32}$/i.test(name) ? name.toLowerCase() : null;
}

const profile = readProfile(process.argv);
app.setName('Sambung');
app.setAppUserModelId('site.radithyama.sambung');
// Before the lock below, which is held once per data folder.
const dataFolder = profile ? `Sambung-${profile}` : 'Sambung';
const dataRoot = (!app.isPackaged && process.env['SAMBUNG_DATA_DIR']) || app.getPath('appData');
app.setPath('userData', join(dataRoot, dataFolder));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let desktop: DesktopApp | null = null;
  let earlyLink: string | null = null;

  registerAppScheme();
  restrictWebContents();
  if (app.isPackaged && !profile) app.setAsDefaultProtocolClient(LINK_SCHEME);
  app.on('second-instance', (_, args) => {
    if (desktop) desktop.secondInstance(args);
    else earlyLink = linkFromArguments(args);
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (desktop) desktop.followLink(url);
    else earlyLink = url;
  });

  void app.whenReady().then(async () => {
    serveInterface();
    const starting = new DesktopApp(profile);
    await starting.start();
    desktop = starting;
    desktop.followLink(earlyLink);
  });
}
