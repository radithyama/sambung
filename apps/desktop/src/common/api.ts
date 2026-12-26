/** Everything the interface can ask of the main process, and hear back from it. */
import {
  dueDateSchema,
  loginRequestSchema,
  messageBodySchema,
  taskStatusSchema,
  taskTitleSchema,
  type Channel,
  type ChatMessage,
  type ServerInfo,
  type Suggestion,
  type TaskRecord,
  type User,
} from '@sambung/shared';
import { z } from 'zod';
import type { Language } from './i18n/index.js';
import { settingsSchema, type Settings } from './settings.js';

export type MessageStatus = 'pending' | 'sent' | 'failed';

export interface LocalMessage extends ChatMessage {
  status: MessageStatus;
  /** Sort key within a channel: server order, with unsent messages last. */
  position: number;
}

export interface MessagePage {
  messages: LocalMessage[];
  hasOlder: boolean;
  hasNewer: boolean;
}

export interface SearchHit {
  message: LocalMessage;
  /** Text around the match, split so that every second part is a matching word. */
  parts: string[];
}

export type ConnectionState = 'online' | 'connecting' | 'offline' | 'paused' | 'outdated';

export interface ConnectionStatus {
  state: ConnectionState;
  /** Changes made here that the server has not confirmed yet. */
  unsent: number;
  /** True while older messages are still being downloaded. */
  catchingUp: boolean;
}

export interface Directory {
  users: User[];
  channels: Channel[];
}

export interface Workspace extends Directory {
  me: User;
  unread: Record<string, number>;
  tasks: TaskRecord[];
  suggestions: Suggestion[];
  onlineUserIds: string[];
}

export interface Bootstrap {
  workspace: Workspace | null;
  connection: ConnectionStatus;
  settings: Settings;
  language: Language;
  serverUrl: string;
  version: string;
  platform: NodeJS.Platform;
  updateReady: string | null;
}

export type LoginResult =
  | { ok: true }
  | { ok: false; reason: 'credentials' | 'unreachable' | 'insecure_url' | 'too_many_attempts' };

export type NoticeKey = 'taskRejected' | 'sessionExpired';

const id = z.uuid();
const channelInput = z.object({ channelId: id });
const taskPatch = z.object({
  title: taskTitleSchema.optional(),
  assigneeId: id.nullable().optional(),
  dueDate: dueDateSchema.nullable().optional(),
  status: taskStatusSchema.optional(),
  deleted: z.boolean().optional(),
});

/** Checked again in the main process, because the interface shows text from other people. */
export const inputSchemas = {
  getBootstrap: z.undefined(),
  getServerInfo: z.object({ serverUrl: z.string().max(300) }),
  login: loginRequestSchema.extend({ serverUrl: z.string().max(300) }),
  logout: z.undefined(),
  listMessages: channelInput.extend({
    before: z.number().optional(),
    after: z.number().optional(),
    around: id.optional(),
  }),
  sendMessage: channelInput.extend({ body: messageBodySchema }),
  retryMessage: z.object({ messageId: id }),
  discardMessage: z.object({ messageId: id }),
  setTyping: channelInput,
  markRead: channelInput,
  createTask: channelInput.extend({
    title: taskTitleSchema,
    assigneeId: id.nullable(),
    dueDate: dueDateSchema.nullable(),
    sourceMessageId: id.nullable(),
    suggestionId: id.nullable(),
  }),
  updateTask: z.object({ taskId: id, patch: taskPatch }),
  dismissSuggestion: z.object({ suggestionId: id }),
  search: z.object({ query: z.string().max(200) }),
  copyMessageLink: z.object({ messageId: id }),
  exportConversation: channelInput,
  exportTasks: z.undefined(),
  updateSettings: settingsSchema.partial(),
  installUpdate: z.undefined(),
} as const;

type Inputs = { [K in keyof typeof inputSchemas]: z.infer<(typeof inputSchemas)[K]> };

export interface Outputs {
  getBootstrap: Bootstrap;
  getServerInfo: ServerInfo | null;
  login: LoginResult;
  logout: void;
  listMessages: MessagePage;
  sendMessage: void;
  retryMessage: void;
  discardMessage: void;
  setTyping: void;
  markRead: void;
  createTask: void;
  updateTask: void;
  dismissSuggestion: void;
  search: SearchHit[];
  copyMessageLink: void;
  /** False when the person closed the save window. */
  exportConversation: boolean;
  exportTasks: boolean;
  updateSettings: { settings: Settings; language: Language };
  installUpdate: void;
}

export type Method = keyof Inputs;
export type Input<M extends Method> = Inputs[M];

export interface AppEvents {
  workspace: Workspace | null;
  directory: Directory;
  connection: ConnectionStatus;
  messages: LocalMessage[];
  messageRemoved: { channelId: string; messageId: string };
  /** Too much changed to list, so whatever is on screen should be loaded again. */
  historyChanged: null;
  tasks: TaskRecord[];
  suggestions: Suggestion[];
  unread: Record<string, number>;
  presence: string[];
  typing: { channelId: string; userId: string };
  openMessage: { channelId: string; messageId: string };
  notice: NoticeKey;
  updateReady: string;
}

export type EventName = keyof AppEvents;

export interface Bridge {
  invoke<M extends Method>(
    method: M,
    ...input: Input<M> extends undefined ? [] : [Input<M>]
  ): Promise<Outputs[M]>;
  on<E extends EventName>(event: E, listener: (payload: AppEvents[E]) => void): () => void;
}
