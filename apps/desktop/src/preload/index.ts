import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Bridge, EventName, Method } from '../common/api.js';
import { eventChannel, invokeChannel } from '../common/channels.js';

const METHODS: Record<Method, true> = {
  getBootstrap: true,
  getServerInfo: true,
  login: true,
  logout: true,
  listMessages: true,
  sendMessage: true,
  retryMessage: true,
  discardMessage: true,
  setTyping: true,
  markRead: true,
  createTask: true,
  updateTask: true,
  dismissSuggestion: true,
  search: true,
  copyMessageLink: true,
  exportConversation: true,
  exportTasks: true,
  updateSettings: true,
  installUpdate: true,
};
const EVENTS: Record<EventName, true> = {
  workspace: true,
  directory: true,
  connection: true,
  messages: true,
  messageRemoved: true,
  historyChanged: true,
  tasks: true,
  suggestions: true,
  unread: true,
  presence: true,
  typing: true,
  openMessage: true,
  notice: true,
  updateReady: true,
};

const bridge = {
  invoke(method: Method, input?: unknown) {
    if (!Object.hasOwn(METHODS, method)) throw new Error('Unknown method');
    return ipcRenderer.invoke(invokeChannel(method), input);
  },
  on(event: EventName, listener: (payload: unknown) => void) {
    if (!Object.hasOwn(EVENTS, event)) throw new Error('Unknown event');
    const channel = eventChannel(event);
    // The IPC event object stays here: it would hand the page a way to send messages.
    const forward = (_: IpcRendererEvent, payload: unknown) => listener(payload);
    ipcRenderer.on(channel, forward);
    return () => ipcRenderer.removeListener(channel, forward);
  },
} as Bridge;

contextBridge.exposeInMainWorld('sambung', bridge);
