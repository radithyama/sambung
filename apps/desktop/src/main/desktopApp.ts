import { createWriteStream, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  app,
  type BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeTheme,
  Notification,
  powerMonitor,
  Tray,
} from 'electron';
import type {
  AppEvents,
  Bootstrap,
  EventName,
  Input,
  LocalMessage,
  LoginResult,
} from '../common/api.js';
import { eventChannel } from '../common/channels.js';
import {
  resolveLanguage,
  translate,
  type Language,
  type MessageKey,
  type Params,
} from '../common/i18n/index.js';
import { parseSettings, type Settings } from '../common/settings.js';
import { CredentialStore, type Credentials } from './credentials.js';
import { linkFromArguments, messageIdFromLink, messageLink } from './deepLink.js';
import { conversationToMarkdown, tasksToCsv } from './exporter.js';
import { readJson, writeJson } from './files.js';
import { registerHandlers, type Handlers } from './ipc.js';
import { LocalStore } from './localStore.js';
import { fetchServerInfo, login, logout, normalizeServerUrl } from './serverApi.js';
import { installUpdate, watchForUpdates } from './updater.js';
import { createWindow } from './window.js';
import { WorkspaceSession } from './workspaceSession.js';

const DEFAULT_SERVER = 'http://localhost:8787';
const MAX_NOTIFICATION_TEXT = 180;

/** Connects the signed-in session to the window, notifications, tray and system. */
export class DesktopApp {
  private readonly paths = {
    settings: join(app.getPath('userData'), 'settings.json'),
    window: join(app.getPath('userData'), 'window.json'),
    credentials: join(app.getPath('userData'), 'session.json'),
  };
  private readonly credentialStore = new CredentialStore(this.paths.credentials);
  private readonly icon = join(app.getAppPath(), 'assets', 'icon.png');
  /** Shown notifications, held so that they aren't garbage collected before a click. */
  private readonly notifications = new Set<Notification>();
  private settings: Settings;
  private credentials: Credentials | null = null;
  private session: WorkspaceSession | null = null;
  private window: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private updateReady: string | null = null;
  private pendingMessageId: string | null = null;
  private visibleChannelId: string | null = null;
  private quitting = false;

  constructor(private readonly profile: string | null) {
    this.settings = parseSettings(readJson(this.paths.settings));
  }

  async start(): Promise<void> {
    this.applySettings();
    this.credentials = await this.credentialStore.load();
    if (this.credentials) this.openSession(this.credentials);
    registerHandlers(this.handlers());
    this.showWindow();
    this.followLink(linkFromArguments(process.argv));

    app.on('activate', () => this.showWindow());
    app.on('before-quit', () => {
      this.quitting = true;
    });
    app.on('will-quit', () => this.session?.close());
    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin' && !this.settings.keepRunning) app.quit();
    });
    powerMonitor.on('resume', () => this.session?.reconnect());
    powerMonitor.on('unlock-screen', () => this.session?.reconnect());
    watchForUpdates((version) => {
      this.updateReady = version;
      this.emit('updateReady', version);
    });
  }

  /** The person started the app again, possibly by clicking a link. */
  secondInstance(args: string[]): void {
    this.showWindow();
    this.followLink(linkFromArguments(args));
  }

  followLink(link: string | null): void {
    const messageId = link && messageIdFromLink(link);
    if (messageId) this.openMessage(messageId);
  }

  private get language(): Language {
    return resolveLanguage(this.settings.language, app.getLocale());
  }

  private text(key: MessageKey, params?: Params): string {
    return translate(this.language, key, params);
  }

  private readonly emit = <E extends EventName>(event: E, payload: AppEvents[E]): void => {
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send(eventChannel(event), payload);
    }
  };

  private showWindow(): void {
    if (this.window) {
      if (this.window.isMinimized()) this.window.restore();
      this.window.show();
      this.window.focus();
      return;
    }
    const name = this.text('appName');
    const window = createWindow({
      statePath: this.paths.window,
      title: this.profile ? `${name} (${this.profile})` : name,
      icon: this.icon,
      dark: nativeTheme.shouldUseDarkColors,
      textScale: this.settings.textScale,
    });
    this.window = window;
    window.webContents.on('did-finish-load', () => this.applyTextScale());
    window.webContents.on('render-process-gone', (_, { reason }) => {
      if (reason !== 'clean-exit' && !this.quitting) void this.recoverFromCrash(window);
    });
    window.on('closed', () => {
      this.window = null;
      this.visibleChannelId = null;
    });
  }

  private async recoverFromCrash(window: BrowserWindow): Promise<void> {
    const { response } = await dialog.showMessageBox({
      type: 'error',
      title: this.text('crashTitle'),
      message: this.text('crashTitle'),
      detail: this.text('crashBody'),
      buttons: [this.text('crashReopen'), this.text('crashQuit')],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) window.reload();
    else app.quit();
  }

  private databasePath(userId: string): string {
    return join(app.getPath('userData'), `workspace-${userId}.db`);
  }

  private openSession(credentials: Credentials): void {
    this.credentials = credentials;
    this.session = new WorkspaceSession({
      ...credentials,
      store: new LocalStore(this.databasePath(credentials.user.id)),
      workOffline: this.settings.workOffline,
      emit: this.emit,
      onNewMessages: (messages) => this.announce(messages),
      onExpired: () => this.expireSession(),
    });
    this.session.start();
  }

  private closeSession(): void {
    this.session?.close();
    this.session = null;
    this.credentials = null;
    this.credentialStore.clear();
    this.visibleChannelId = null;
    this.emit('workspace', null);
  }

  /** Unlike signing out, this keeps the local copy, including anything unsent. */
  private expireSession(): void {
    this.closeSession();
    this.emit('notice', 'sessionExpired');
  }

  private async login(input: Input<'login'>): Promise<LoginResult> {
    const serverUrl = normalizeServerUrl(input.serverUrl);
    if (!serverUrl) return { ok: false, reason: 'insecure_url' };
    const outcome = await login(serverUrl, input);
    if (!outcome.ok) return outcome;
    this.session?.close();
    const credentials = { serverUrl, user: outcome.user, token: outcome.token };
    await this.credentialStore.save(credentials);
    this.openSession(credentials);
    this.emit('workspace', this.requireSession().workspace);
    return { ok: true };
  }

  private async logout(): Promise<void> {
    const credentials = this.credentials;
    if (!credentials) return;
    this.closeSession();
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(this.databasePath(credentials.user.id) + suffix, { force: true });
    }
    await logout(credentials.serverUrl, credentials.token);
  }

  private requireSession(): WorkspaceSession {
    if (!this.session) throw new Error('Nobody is signed in');
    return this.session;
  }

  private bootstrap(): Bootstrap {
    const bootstrap: Bootstrap = {
      workspace: this.session?.workspace ?? null,
      connection: this.session?.connection ?? { state: 'offline', unsent: 0, catchingUp: false },
      settings: this.settings,
      language: this.language,
      serverUrl: this.credentials?.serverUrl ?? DEFAULT_SERVER,
      version: app.getVersion(),
      platform: process.platform,
      updateReady: this.updateReady,
    };
    if (this.pendingMessageId && this.session) {
      const messageId = this.pendingMessageId;
      this.pendingMessageId = null;
      // After this reply arrives, so the interface is ready to show it.
      setTimeout(() => this.openMessage(messageId), 0);
    }
    return bootstrap;
  }

  private handlers(): Handlers {
    const session = () => this.requireSession();
    return {
      getBootstrap: () => this.bootstrap(),
      getServerInfo: ({ serverUrl }) => {
        const url = normalizeServerUrl(serverUrl);
        return url ? fetchServerInfo(url) : null;
      },
      login: (input) => this.login(input),
      logout: () => this.logout(),
      listMessages: (input) => session().listMessages(input),
      sendMessage: (input) => session().sendMessage(input),
      retryMessage: ({ messageId }) => session().retryMessage(messageId),
      discardMessage: ({ messageId }) => session().discardMessage(messageId),
      setTyping: ({ channelId }) => session().sendTyping(channelId),
      markRead: ({ channelId }) => {
        this.visibleChannelId = channelId;
        session().markRead(channelId);
      },
      createTask: (input) => session().createTask(input),
      updateTask: (input) => session().updateTask(input),
      dismissSuggestion: ({ suggestionId }) => session().dismissSuggestion(suggestionId),
      search: ({ query }) => session().search(query),
      copyMessageLink: ({ messageId }) => clipboard.writeText(messageLink(messageId)),
      exportConversation: ({ channelId }) => this.exportConversation(channelId),
      exportTasks: () => this.exportTasks(),
      updateSettings: (patch) => this.updateSettings(patch),
      installUpdate: () => {
        this.quitting = true;
        installUpdate();
      },
    };
  }

  private updateSettings(patch: Partial<Settings>): { settings: Settings; language: Language } {
    const wasOffline = this.settings.workOffline;
    this.settings = { ...this.settings, ...patch };
    writeJson(this.paths.settings, this.settings);
    if (this.settings.workOffline !== wasOffline) {
      this.session?.setWorkOffline(this.settings.workOffline);
    }
    this.applySettings();
    return { settings: this.settings, language: this.language };
  }

  private applySettings(): void {
    nativeTheme.themeSource = this.settings.theme;
    this.applyTextScale();
    this.applyMenu();
    this.applyTray();
  }

  private applyTextScale(): void {
    this.window?.webContents.setZoomFactor(this.settings.textScale);
  }

  private applyMenu(): void {
    // The standard roles provide copy, paste and undo shortcuts on every platform.
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
        { role: 'editMenu' },
        {
          role: 'windowMenu',
          submenu: [
            { role: 'minimize' },
            { role: 'close' },
            ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }]),
          ],
        },
      ]),
    );
  }

  private applyTray(): void {
    if (!this.settings.keepRunning) {
      this.tray?.destroy();
      this.tray = null;
      return;
    }
    if (!this.tray) {
      this.tray = new Tray(join(app.getAppPath(), 'assets', 'tray.png'));
      this.tray.on('click', () => this.showWindow());
    }
    this.tray.setToolTip(this.text('appName'));
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: this.text('trayOpen'), click: () => this.showWindow() },
        { label: this.text('trayQuit'), click: () => app.quit() },
      ]),
    );
  }

  private announce(messages: LocalMessage[]): void {
    if (!this.settings.notifications || !Notification.isSupported()) return;
    const focused = this.window?.isFocused() ?? false;
    const unseen = messages.filter((m) => !focused || m.channelId !== this.visibleChannelId);
    const latest = unseen.at(-1);
    if (!latest) return;

    const { users, channels } = this.requireSession().workspace;
    const name = users.find((user) => user.id === latest.authorId)?.displayName ?? '';
    const channel = channels.find(({ id }) => id === latest.channelId)?.name ?? '';
    const single = unseen.length === 1;
    const preview = this.settings.notificationPreview
      ? latest.body.slice(0, MAX_NOTIFICATION_TEXT)
      : this.text('notifyHidden');
    const notification = new Notification({
      title: single ? this.text('notifyTitle', { name, channel }) : this.text('appName'),
      body: single ? preview : this.text('notifyMany', { count: unseen.length }),
      icon: this.icon,
    });
    this.notifications.add(notification);
    const release = () => this.notifications.delete(notification);
    notification.on('close', release);
    notification.on('failed', release);
    notification.on('click', () => {
      release();
      this.openMessage(latest.id);
    });
    notification.show();
  }

  private openMessage(messageId: string): void {
    const loading = !this.window || this.window.webContents.isLoading();
    this.showWindow();
    if (loading || !this.session) {
      this.pendingMessageId = messageId;
      return;
    }
    const channelId = this.session.channelOf(messageId);
    if (channelId) this.emit('openMessage', { channelId, messageId });
  }

  private async chooseFile(name: string, extension: string): Promise<string | null> {
    if (!this.window) return null;
    const safeName = name.replace(/[<>:"/\\|?*]/g, ' ').trim();
    const { canceled, filePath } = await dialog.showSaveDialog(this.window, {
      defaultPath: join(app.getPath('documents'), `${safeName}.${extension}`),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    return canceled ? null : filePath;
  }

  private async exportConversation(channelId: string): Promise<boolean> {
    const session = this.requireSession();
    const directory = session.workspace;
    const channel = directory.channels.find(({ id }) => id === channelId);
    if (!channel) return false;
    const path = await this.chooseFile(channel.name, 'md');
    if (!path) return false;
    const lines = conversationToMarkdown(
      channel.name,
      session.conversation(channelId),
      directory,
      this.language,
    );
    await pipeline(Readable.from(lines), createWriteStream(path));
    return true;
  }

  private async exportTasks(): Promise<boolean> {
    const { tasks, ...directory } = this.requireSession().workspace;
    const path = await this.chooseFile(this.text('tasks'), 'csv');
    if (!path) return false;
    await writeFile(path, tasksToCsv(tasks, directory, this.language));
    return true;
  }
}
