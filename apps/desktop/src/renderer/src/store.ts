import type { Suggestion, TaskRecord, User } from '@sambung/shared';
import { create } from 'zustand';
import type {
  Bootstrap,
  ConnectionStatus,
  Directory,
  LocalMessage,
  MessagePage,
  Workspace,
} from '../../common/api.js';
import type { Language, MessageKey } from '../../common/i18n/index.js';
import type { Settings } from '../../common/settings.js';
import { bridge } from './bridge.js';

/** More than this and the far end is dropped, so long conversations stay fast. */
const MAX_LOADED = 300;
const TYPING_VISIBLE_MS = 4000;
const TOAST_MS = 6000;

export interface TaskDraft {
  taskId: string | null;
  channelId: string;
  title: string;
  assigneeId: string | null;
  dueDate: string | null;
  sourceMessageId: string | null;
  suggestionId: string | null;
}

export type Dialog =
  | { type: 'search' }
  | { type: 'settings' }
  | { type: 'signOut' }
  | { type: 'task'; draft: TaskDraft };

export interface Toast {
  id: number;
  text: MessageKey;
  undo?: () => void;
}

export interface SignedIn extends Directory {
  me: User;
  unread: Record<string, number>;
  tasks: Record<string, TaskRecord>;
  /** Open suggestions, by the message they belong to. */
  suggestions: Record<string, Suggestion>;
  onlineUserIds: string[];
}

interface State {
  app: Omit<Bootstrap, 'workspace' | 'connection' | 'settings' | 'language'> | null;
  settings: Settings;
  language: Language;
  connection: ConnectionStatus;
  workspace: SignedIn | null;
  channelId: string | null;
  page: MessagePage;
  /** The message to scroll to and point out. */
  targetId: string | null;
  drafts: Record<string, string>;
  typing: Record<string, string[]>;
  dialog: Dialog | null;
  toasts: Toast[];
  /** Read aloud by screen readers. */
  announcement: LocalMessage | null;
  tasksOpen: boolean;
  menuOpen: boolean;
}

const EMPTY_PAGE: MessagePage = { messages: [], hasOlder: false, hasNewer: false };

export const useStore = create<State>()(() => ({
  app: null,
  settings: undefined as unknown as Settings,
  language: 'en',
  connection: { state: 'offline', unsent: 0, catchingUp: false },
  workspace: null,
  channelId: null,
  page: EMPTY_PAGE,
  targetId: null,
  drafts: {},
  typing: {},
  dialog: null,
  toasts: [],
  announcement: null,
  tasksOpen: window.innerWidth >= 1100,
  menuOpen: false,
}));

const { getState: get, setState: set } = useStore;

/** For parts of the interface that only exist after signing in. */
export function useWorkspace(): SignedIn {
  const workspace = useStore((state) => state.workspace);
  if (!workspace) throw new Error('Nobody is signed in');
  return workspace;
}

const byId = <T extends { id: string }>(items: T[]) =>
  Object.fromEntries(items.map((item) => [item.id, item]));

const openByMessage = (suggestions: Suggestion[]) =>
  Object.fromEntries(suggestions.map((suggestion) => [suggestion.messageId, suggestion]));

function toSignedIn(workspace: Workspace): SignedIn {
  return {
    ...workspace,
    tasks: byId(workspace.tasks),
    suggestions: openByMessage(workspace.suggestions),
  };
}

const updateWorkspace = (change: (workspace: SignedIn) => Partial<SignedIn>) =>
  set(({ workspace }) => ({ workspace: workspace && { ...workspace, ...change(workspace) } }));

/** Loads the first state and follows every change the main process reports. */
export function connectStore(): void {
  bridge.on('workspace', enterWorkspace);
  bridge.on('directory', (directory) => {
    updateWorkspace(() => directory);
    if (!get().channelId && directory.channels[0]) void openChannel(directory.channels[0].id);
  });
  bridge.on('connection', (connection) => set({ connection }));
  bridge.on('messages', receiveMessages);
  bridge.on('messageRemoved', ({ messageId }) =>
    set(({ page }) => ({
      page: { ...page, messages: page.messages.filter(({ id }) => id !== messageId) },
    })),
  );
  bridge.on('historyChanged', () => {
    const { channelId, page } = get();
    if (channelId && !page.hasNewer) void openChannel(channelId);
  });
  bridge.on('tasks', (tasks) =>
    updateWorkspace((workspace) => ({ tasks: { ...workspace.tasks, ...byId(tasks) } })),
  );
  bridge.on('suggestions', (changed) =>
    updateWorkspace((workspace) => {
      const all = { ...workspace.suggestions, ...openByMessage(changed) };
      return {
        suggestions: Object.fromEntries(Object.entries(all).filter(([, s]) => s.state === 'open')),
      };
    }),
  );
  bridge.on('unread', (unread) => updateWorkspace(() => ({ unread })));
  bridge.on('presence', (onlineUserIds) => updateWorkspace(() => ({ onlineUserIds })));
  bridge.on('typing', showTyping);
  bridge.on('openMessage', ({ channelId, messageId }) => void openChannel(channelId, messageId));
  bridge.on('notice', (notice) =>
    showToast(notice === 'taskRejected' ? 'noticeTaskRejected' : 'noticeSessionExpired'),
  );
  bridge.on('updateReady', (updateReady) =>
    set(({ app }) => ({ app: app && { ...app, updateReady } })),
  );

  void bridge.invoke('getBootstrap').then((bootstrap) => {
    const { workspace, connection, settings, language, ...app } = bootstrap;
    set({ app, connection, settings, language });
    enterWorkspace(workspace);
  });
}

function enterWorkspace(workspace: Workspace | null): void {
  set({
    workspace: workspace && toSignedIn(workspace),
    channelId: null,
    page: EMPTY_PAGE,
    dialog: null,
    menuOpen: false,
    ...(!workspace && { drafts: {} }),
  });
  const first = workspace?.channels[0];
  if (first) void openChannel(first.id);
}

function receiveMessages(incoming: LocalMessage[]): void {
  const { channelId, page, workspace } = get();
  const spoken = incoming.findLast(({ authorId }) => authorId !== workspace?.me.id);
  if (spoken) set({ announcement: spoken });

  const loaded = new Map(page.messages.map((message) => [message.id, message]));
  let appended = false;
  for (const message of incoming) {
    if (message.channelId !== channelId) continue;
    // While reading history, new messages wait until the newest page is loaded.
    if (page.hasNewer && !loaded.has(message.id)) continue;
    appended ||= !loaded.has(message.id);
    loaded.set(message.id, message);
  }
  const messages = [...loaded.values()].sort((a, b) => a.position - b.position);
  const trimmed = appended && messages.length > MAX_LOADED;
  set({
    page: {
      messages: trimmed ? messages.slice(-MAX_LOADED) : messages,
      hasOlder: page.hasOlder || trimmed,
      hasNewer: page.hasNewer,
    },
  });
}

const typingTimers = new Map<string, number>();

function showTyping({ channelId, userId }: { channelId: string; userId: string }): void {
  const key = `${channelId}:${userId}`;
  const without = (ids: string[] = []) => ids.filter((id) => id !== userId);
  const update = (change: (ids: string[] | undefined) => string[]) =>
    set(({ typing }) => ({ typing: { ...typing, [channelId]: change(typing[channelId]) } }));
  window.clearTimeout(typingTimers.get(key));
  update((ids) => [...without(ids), userId]);
  typingTimers.set(
    key,
    window.setTimeout(() => update(without), TYPING_VISIBLE_MS),
  );
}

export async function openChannel(channelId: string, messageId?: string): Promise<void> {
  const switching = get().channelId !== channelId;
  set({ channelId, menuOpen: false, dialog: null, ...(switching && { page: EMPTY_PAGE }) });
  const page = await bridge.invoke('listMessages', {
    channelId,
    ...(messageId && { around: messageId }),
  });
  if (get().channelId === channelId) set({ page, targetId: messageId ?? null });
}

let loadingMore = false;

async function loadMore(
  request: { before: number } | { after: number },
  join: (current: MessagePage, loaded: MessagePage) => MessagePage,
): Promise<void> {
  const { channelId } = get();
  if (!channelId || loadingMore) return;
  loadingMore = true;
  try {
    const loaded = await bridge.invoke('listMessages', { channelId, ...request });
    if (get().channelId === channelId) set(({ page }) => ({ page: join(page, loaded) }));
  } finally {
    loadingMore = false;
  }
}

export async function loadOlder(): Promise<void> {
  const { page } = get();
  const first = page.messages[0];
  if (!page.hasOlder || !first) return;
  await loadMore({ before: first.position }, (current, loaded) => {
    const messages = [...loaded.messages, ...current.messages];
    return {
      messages: messages.slice(0, MAX_LOADED),
      hasOlder: loaded.hasOlder,
      hasNewer: current.hasNewer || messages.length > MAX_LOADED,
    };
  });
}

export async function loadNewer(): Promise<void> {
  const { page } = get();
  const last = page.messages.at(-1);
  if (!page.hasNewer || !last) return;
  await loadMore({ after: last.position }, (current, loaded) => {
    const messages = [...current.messages, ...loaded.messages];
    return {
      messages: messages.slice(-MAX_LOADED),
      hasOlder: current.hasOlder || messages.length > MAX_LOADED,
      hasNewer: loaded.hasNewer,
    };
  });
}

export async function sendMessage(channelId: string, body: string): Promise<void> {
  await bridge.invoke('sendMessage', { channelId, body });
  set(({ drafts }) => ({ drafts: { ...drafts, [channelId]: '' } }));
  // Your own message should always be in view, even when you were reading history.
  if (get().page.hasNewer) await openChannel(channelId);
}

export const setDraft = (channelId: string, text: string) =>
  set(({ drafts }) => ({ drafts: { ...drafts, [channelId]: text } }));

export async function changeSettings(patch: Partial<Settings>): Promise<void> {
  set(await bridge.invoke('updateSettings', patch));
}

export const openDialog = (dialog: Dialog) => set({ dialog, menuOpen: false });
export const closeDialog = () => set({ dialog: null });
export const setMenuOpen = (menuOpen: boolean) => set({ menuOpen });
export const setTasksOpen = (tasksOpen: boolean) => set({ tasksOpen });
export const clearTarget = () => set({ targetId: null });

export function newTaskDraft(channelId: string, from: Partial<TaskDraft> = {}): TaskDraft {
  return {
    taskId: null,
    channelId,
    title: '',
    assigneeId: null,
    dueDate: null,
    sourceMessageId: null,
    suggestionId: null,
    ...from,
  };
}

export async function createTask(draft: TaskDraft): Promise<void> {
  const { taskId: _, ...input } = draft;
  await bridge.invoke('createTask', input);
  showToast('taskCreated');
}

export async function deleteTask(taskId: string): Promise<void> {
  await bridge.invoke('updateTask', { taskId, patch: { deleted: true } });
  showToast('taskDeleted', () => {
    void bridge.invoke('updateTask', { taskId, patch: { deleted: false } });
  });
}

let nextToastId = 1;

export function showToast(text: MessageKey, undo?: () => void): void {
  const toast: Toast = { id: nextToastId++, text, ...(undo && { undo }) };
  set(({ toasts }) => ({ toasts: [...toasts.slice(-2), toast] }));
  window.setTimeout(() => dismissToast(toast.id), TOAST_MS);
}

export const dismissToast = (id: number) =>
  set(({ toasts }) => ({ toasts: toasts.filter((toast) => toast.id !== id) }));

/** Runs an action started by a click, and says so if it fails. */
export function run(action: Promise<unknown>): void {
  action.catch((error: unknown) => {
    console.error(error);
    showToast('somethingWrong');
  });
}
