import { app } from 'electron';
import electronUpdater from 'electron-updater';

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/** Downloads updates in the background. The person decides when to restart. */
export function watchForUpdates(onReady: (version: string) => void): void {
  if (!app.isPackaged) return;
  const { autoUpdater } = electronUpdater;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', ({ version }) => onReady(version));
  autoUpdater.on('error', (error) => console.warn('Update check failed:', error.message));
  const check = () => void autoUpdater.checkForUpdates().catch(() => undefined);
  check();
  setInterval(check, CHECK_INTERVAL_MS).unref();
}

export function installUpdate(): void {
  electronUpdater.autoUpdater.quitAndInstall();
}
