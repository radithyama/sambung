import { WebSocket } from 'ws';
import {
  CloseCode,
  MAX_OPS_PER_PUSH,
  PROTOCOL_VERSION,
  serverFrameSchema,
  type ClientFrame,
  type OpResult,
  type ServerEvent,
  type ServerFrame,
} from '@sambung/shared';
import type { ConnectionState, ConnectionStatus } from '../common/api.js';
import type { LocalStore } from './localStore.js';

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
/** The server pings every 25 seconds, so a longer silence means the connection is dead. */
const SILENCE_LIMIT_MS = 60_000;
const TYPING_INTERVAL_MS = 2500;

type Welcome = Extract<ServerFrame, { type: 'welcome' }>;

export interface SyncListener {
  onStatus(status: ConnectionStatus): void;
  onWelcome(welcome: Welcome): void;
  /** `live` is false while catching up on what happened earlier. */
  onEvents(events: ServerEvent[], live: boolean): void;
  onSettled(results: OpResult[]): void;
  onPresence(onlineUserIds: string[]): void;
  onTyping(channelId: string, userId: string): void;
  onSessionExpired(): void;
}

export interface SyncOptions {
  serverUrl: string;
  token: string;
  store: LocalStore;
  listener: SyncListener;
  paused: boolean;
}

/** Keeps the local store and the server in step whenever a connection is available. */
export class SyncEngine {
  private socket: WebSocket | null = null;
  private state: ConnectionState;
  private caughtUp = false;
  private awaitingAck = false;
  private attempts = 0;
  private retryTimer: NodeJS.Timeout | undefined;
  private silenceTimer: NodeJS.Timeout | undefined;
  private readonly lastTyping = new Map<string, number>();

  constructor(private readonly options: SyncOptions) {
    this.state = options.paused ? 'paused' : 'offline';
  }

  get status(): ConnectionStatus {
    return {
      state: this.state,
      unsent: this.options.store.unsentCount(),
      catchingUp: this.state === 'online' && !this.caughtUp,
    };
  }

  start(): void {
    if (this.state === 'offline') this.connect();
  }

  stop(): void {
    this.disconnect();
    this.state = 'paused';
  }

  setPaused(paused: boolean): void {
    if (paused === (this.state === 'paused')) return;
    this.disconnect();
    this.setState(paused ? 'paused' : 'offline');
    if (!paused) this.connect();
  }

  /** Skips the remaining wait, for example when the computer wakes up. */
  retryNow(): void {
    if (this.state !== 'offline') return;
    this.attempts = 0;
    this.connect();
  }

  /** Sends whatever is waiting, one batch at a time and in order. */
  flush(): void {
    if (this.state !== 'online' || this.awaitingAck) return;
    const ops = this.options.store.nextOperations(MAX_OPS_PER_PUSH);
    if (ops.length === 0) return;
    this.awaitingAck = true;
    this.send({ type: 'push', ops });
  }

  localChange(): void {
    this.options.listener.onStatus(this.status);
    this.flush();
  }

  sendTyping(channelId: string): void {
    const now = Date.now();
    if (this.state !== 'online' || now - (this.lastTyping.get(channelId) ?? 0) < TYPING_INTERVAL_MS)
      return;
    this.lastTyping.set(channelId, now);
    this.send({ type: 'typing', channelId });
  }

  private connect(): void {
    clearTimeout(this.retryTimer);
    this.setState('connecting');
    const url = new URL('/v1/socket', this.options.serverUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url, { handshakeTimeout: 10_000 });
    this.socket = socket;
    this.watchForSilence();

    // Handlers ignore a socket that has been replaced since.
    const current =
      <A extends unknown[]>(handler: (...args: A) => void) =>
      (...args: A) => {
        if (this.socket === socket) handler(...args);
      };
    socket.on(
      'open',
      current(() =>
        this.send({
          type: 'hello',
          version: PROTOCOL_VERSION,
          token: this.options.token,
          cursor: this.options.store.cursor,
        }),
      ),
    );
    socket.on(
      'ping',
      current(() => this.watchForSilence()),
    );
    socket.on(
      'message',
      current((data) => {
        this.watchForSilence();
        // ws delivers a Buffer unless another binary type is chosen.
        this.receive((data as Buffer).toString());
      }),
    );
    socket.on(
      'close',
      current((code) => this.closed(code)),
    );
    // A close event always follows and handles the retry.
    socket.on('error', () => undefined);
  }

  private receive(data: string): void {
    const frame = this.parse(data);
    if (!frame) {
      this.socket?.close(1007);
      return;
    }
    const { listener } = this.options;
    switch (frame.type) {
      case 'welcome':
        this.attempts = 0;
        this.setState('online');
        listener.onWelcome(frame);
        this.flush();
        break;
      case 'events': {
        const live = this.caughtUp;
        listener.onEvents(frame.events, live);
        if (frame.upToDate && !this.caughtUp) {
          this.caughtUp = true;
          listener.onStatus(this.status);
        }
        break;
      }
      case 'ack':
        this.awaitingAck = false;
        listener.onSettled(frame.results);
        this.localChange();
        break;
      case 'presence':
        listener.onPresence(frame.onlineUserIds);
        break;
      case 'typing':
        listener.onTyping(frame.channelId, frame.userId);
        break;
    }
  }

  private parse(data: string): ServerFrame | null {
    try {
      return serverFrameSchema.parse(JSON.parse(data));
    } catch {
      return null;
    }
  }

  private closed(code: number): void {
    this.disconnect();
    if (code === CloseCode.unauthorized) {
      this.setState('offline');
      this.options.listener.onSessionExpired();
      return;
    }
    if (code === CloseCode.unsupportedVersion) {
      this.setState('outdated');
      return;
    }
    this.setState('offline');
    this.options.listener.onPresence([]);
    // Random spread keeps every client from returning at the same moment.
    const ceiling = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** this.attempts);
    this.attempts += 1;
    this.retryTimer = setTimeout(() => this.connect(), ceiling * (0.5 + Math.random() / 2));
  }

  private disconnect(): void {
    clearTimeout(this.retryTimer);
    clearTimeout(this.silenceTimer);
    const socket = this.socket;
    this.socket = null;
    this.caughtUp = false;
    this.awaitingAck = false;
    socket?.terminate();
  }

  private watchForSilence(): void {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => this.socket?.terminate(), SILENCE_LIMIT_MS);
  }

  private setState(state: ConnectionState): void {
    this.state = state;
    this.options.listener.onStatus(this.status);
  }

  private send(frame: ClientFrame): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(frame));
  }
}
