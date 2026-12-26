import { randomUUID } from 'node:crypto';
import {
  createRegisters,
  editRegisters,
  HybridClock,
  latestTimestamp,
  type OpResult,
  type ServerEvent,
  type TaskRecord,
  type User,
} from '@sambung/shared';
import type {
  AppEvents,
  ConnectionStatus,
  EventName,
  Input,
  LocalMessage,
  MessagePage,
  SearchHit,
  Workspace,
} from '../common/api.js';
import type { LocalStore } from './localStore.js';
import { SyncEngine, type SyncListener } from './syncEngine.js';

/** Above this many changes at once, the interface reloads instead of patching. */
const MAX_PATCHED_MESSAGES = 100;

export type Emit = <E extends EventName>(event: E, payload: AppEvents[E]) => void;

export interface SessionOptions {
  user: User;
  token: string;
  serverUrl: string;
  store: LocalStore;
  workOffline: boolean;
  emit: Emit;
  onNewMessages: (messages: LocalMessage[]) => void;
  onExpired: () => void;
}

/** Everything one signed-in person can do. It has no dependency on Electron. */
export class WorkspaceSession implements SyncListener {
  private readonly store: LocalStore;
  private readonly sync: SyncEngine;
  private readonly clock: HybridClock;
  private onlineUserIds: string[] = [];
  private firstSync: boolean;

  constructor(private readonly options: SessionOptions) {
    this.store = options.store;
    this.firstSync = this.store.cursor === 0;
    this.clock = new HybridClock(this.deviceId(), () => Date.now() + this.clockOffset);
    for (const task of this.store.tasks()) this.clock.observe(latestTimestamp(task.fields));
    this.sync = new SyncEngine({
      serverUrl: options.serverUrl,
      token: options.token,
      store: this.store,
      paused: options.workOffline,
      listener: this,
    });
  }

  start(): void {
    this.sync.start();
  }

  close(): void {
    this.sync.stop();
    this.store.close();
  }

  get connection(): ConnectionStatus {
    return this.sync.status;
  }

  get workspace(): Workspace {
    return {
      ...this.store.directory(),
      me: this.options.user,
      unread: this.store.unreadCounts(this.options.user.id),
      tasks: this.store.tasks(),
      suggestions: this.store.openSuggestions(),
      onlineUserIds: this.onlineUserIds,
    };
  }

  setWorkOffline(offline: boolean): void {
    this.sync.setPaused(offline);
    if (offline) this.onPresence([]);
  }

  reconnect(): void {
    this.sync.retryNow();
  }

  listMessages({ channelId, before, after, around }: Input<'listMessages'>): MessagePage {
    if (around) return this.store.pageAround(channelId, around);
    if (before !== undefined) return this.store.pageBefore(channelId, before);
    if (after !== undefined) return this.store.pageAfter(channelId, after);
    return this.store.latestPage(channelId);
  }

  conversation(channelId: string): Iterable<LocalMessage> {
    return this.store.conversation(channelId);
  }

  channelOf(messageId: string): string | undefined {
    return this.store.message(messageId)?.channelId;
  }

  search(query: string): SearchHit[] {
    return this.store.search(query);
  }

  sendMessage({ channelId, body }: Input<'sendMessage'>): void {
    const message = this.store.addMessage(
      {
        kind: 'message.create',
        opId: randomUUID(),
        message: {
          id: randomUUID(),
          channelId,
          body,
          sentAt: Date.now() + this.clockOffset,
          utcOffsetMinutes: -new Date().getTimezoneOffset(),
        },
      },
      this.options.user.id,
    );
    this.options.emit('messages', [message]);
    this.sync.localChange();
  }

  retryMessage(messageId: string): void {
    const message = this.store.retryMessage(messageId);
    if (message) this.options.emit('messages', [message]);
    this.sync.localChange();
  }

  discardMessage(messageId: string): void {
    const removed = this.store.discardMessage(messageId);
    if (removed) this.options.emit('messageRemoved', { channelId: removed.channelId, messageId });
    this.sync.localChange();
  }

  sendTyping(channelId: string): void {
    this.sync.sendTyping(channelId);
  }

  markRead(channelId: string): void {
    this.store.markRead(channelId);
    this.emitUnread();
  }

  createTask(input: Input<'createTask'>): void {
    const suggestion = input.suggestionId ? this.store.suggestion(input.suggestionId) : undefined;
    this.saveTask({
      // Sharing the suggestion's id means two people accepting it make one task.
      id: suggestion?.id ?? randomUUID(),
      channelId: input.channelId,
      sourceMessageId: suggestion?.messageId ?? input.sourceMessageId,
      createdBy: this.options.user.id,
      createdAt: Date.now() + this.clockOffset,
      fields: createRegisters(
        {
          title: input.title,
          assigneeId: input.assigneeId,
          dueDate: input.dueDate,
          status: 'open',
          deleted: false,
        },
        this.clock.tick(),
      ),
    });
    if (suggestion) {
      this.options.emit('suggestions', [this.store.acceptSuggestion(suggestion)]);
    }
  }

  updateTask({ taskId, patch }: Input<'updateTask'>): void {
    const task = this.store.task(taskId);
    if (!task) return;
    this.saveTask({ ...task, fields: editRegisters(task.fields, patch, this.clock.tick()) });
  }

  dismissSuggestion(suggestionId: string): void {
    const suggestion = this.store.suggestion(suggestionId);
    if (suggestion?.state !== 'open') return;
    const dismissed = this.store.dismissSuggestion(suggestion, {
      kind: 'suggestion.dismiss',
      opId: randomUUID(),
      suggestionId,
    });
    this.options.emit('suggestions', [dismissed]);
    this.sync.localChange();
  }

  onStatus(status: ConnectionStatus): void {
    if (this.firstSync && status.state === 'online' && !status.catchingUp) {
      // Someone new to this device should not face years of "unread" history.
      this.firstSync = false;
      for (const channel of this.store.directory().channels) this.store.markRead(channel.id);
      this.emitUnread();
    }
    this.options.emit('connection', status);
  }

  onWelcome(welcome: Parameters<SyncListener['onWelcome']>[0]): void {
    this.store.setMeta('clockOffset', String(welcome.serverTime - Date.now()));
    const directory = { users: welcome.users, channels: welcome.channels };
    this.store.saveDirectory(directory);
    this.options.emit('directory', directory);
    this.onPresence(welcome.onlineUserIds);
  }

  onEvents(events: ServerEvent[], live: boolean): void {
    if (events.length === 0) return;
    const { messages, tasks, suggestions } = this.store.applyEvents(events);
    for (const task of tasks) this.clock.observe(latestTimestamp(task.fields));

    if (messages.length > MAX_PATCHED_MESSAGES) this.options.emit('historyChanged', null);
    else if (messages.length > 0) this.options.emit('messages', messages);
    if (tasks.length > 0) this.options.emit('tasks', tasks);
    if (suggestions.length > 0) this.options.emit('suggestions', suggestions);

    const fromOthers = messages.filter((m) => m.authorId !== this.options.user.id);
    if (fromOthers.length > 0) {
      this.emitUnread();
      if (live) this.options.onNewMessages(fromOthers);
    }
  }

  onSettled(results: OpResult[]): void {
    const { failedMessages, rejectedOther } = this.store.settle(results);
    if (failedMessages.length > 0) this.options.emit('messages', failedMessages);
    if (rejectedOther > 0) this.options.emit('notice', 'taskRejected');
  }

  onPresence(onlineUserIds: string[]): void {
    this.onlineUserIds = onlineUserIds;
    this.options.emit('presence', onlineUserIds);
  }

  onTyping(channelId: string, userId: string): void {
    this.options.emit('typing', { channelId, userId });
  }

  onSessionExpired(): void {
    this.options.onExpired();
  }

  private saveTask(task: TaskRecord): void {
    const { createdBy: _, ...payload } = task;
    const saved = this.store.putTask(task, {
      kind: 'task.put',
      opId: randomUUID(),
      task: payload,
    });
    this.options.emit('tasks', [saved]);
    this.sync.localChange();
  }

  private emitUnread(): void {
    this.options.emit('unread', this.store.unreadCounts(this.options.user.id));
  }

  /** How far this computer's clock is from the server's, so a wrong clock can't skew edits. */
  private get clockOffset(): number {
    return Number(this.store.getMeta('clockOffset') ?? 0);
  }

  private deviceId(): string {
    const existing = this.store.getMeta('deviceId');
    if (existing) return existing;
    const created = randomUUID();
    this.store.setMeta('deviceId', created);
    return created;
  }
}
