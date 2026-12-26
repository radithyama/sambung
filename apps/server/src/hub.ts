import type { FastifyBaseLogger } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import {
  clientFrameSchema,
  CloseCode,
  PROTOCOL_VERSION,
  type ClientFrame,
  type ServerFrame,
  type User,
} from '@sambung/shared';
import type { Auth } from './auth.js';
import type { NewMessage, Workspace } from './workspace.js';

const HELLO_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 25_000;
const EVENTS_PER_PAGE = 500;
const RATE_WINDOW_MS = 10_000;
const MAX_FRAMES_PER_WINDOW = 200;

interface Connection {
  socket: WebSocket;
  user: User;
  channelIds: string[];
  cursor: number;
  pumping: boolean;
  pumpAgain: boolean;
}

interface HubOptions {
  auth: Auth;
  workspace: Workspace;
  log: FastifyBaseLogger;
  onMessage: (message: NewMessage) => void;
}

/** Tracks who is connected and delivers events to them. */
export class Hub {
  private readonly connections = new Set<Connection>();
  private readonly alive = new WeakSet<WebSocket>();
  private readonly sockets = new Set<WebSocket>();
  private readonly heartbeat: NodeJS.Timeout;

  constructor(private readonly options: HubOptions) {
    this.heartbeat = setInterval(() => this.checkHeartbeats(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  accept(socket: WebSocket): void {
    this.sockets.add(socket);
    this.alive.add(socket);
    let connection: Connection | null = null;
    let queue = Promise.resolve();
    let windowStart = Date.now();
    let framesInWindow = 0;

    const helloTimer = setTimeout(
      () => socket.close(CloseCode.unauthorized, 'No sign-in received'),
      HELLO_TIMEOUT_MS,
    );

    socket.on('pong', () => this.alive.add(socket));
    socket.on('error', (error) => this.options.log.warn({ err: error }, 'socket error'));
    socket.on('close', () => {
      clearTimeout(helloTimer);
      this.sockets.delete(socket);
      if (connection && this.connections.delete(connection)) this.broadcastPresence();
    });

    const handle = async (data: RawData): Promise<void> => {
      const frame = parseFrame(data);
      if (!frame) return socket.close(1007, 'Unreadable message');
      if (!connection) {
        if (frame.type !== 'hello') return socket.close(CloseCode.unauthorized, 'Sign in first');
        connection = await this.open(socket, frame);
        clearTimeout(helloTimer);
        return;
      }
      await this.receive(connection, frame);
    };

    socket.on('message', (data) => {
      const now = Date.now();
      if (now - windowStart > RATE_WINDOW_MS) {
        windowStart = now;
        framesInWindow = 0;
      }
      framesInWindow += 1;
      if (framesInWindow > MAX_FRAMES_PER_WINDOW) {
        socket.close(CloseCode.rateLimited, 'Too many messages');
        return;
      }
      // One frame at a time, so operations are applied in the order they were sent.
      queue = queue
        .then(() => handle(data))
        .catch((error: unknown) => {
          this.options.log.error({ err: error }, 'could not handle a message');
          socket.close(1011, 'Server error');
        });
    });
  }

  /** Tells every connection that new events may be waiting. */
  notify(): void {
    for (const connection of this.connections) void this.pump(connection);
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const socket of this.sockets) socket.close(1001, 'Server is shutting down');
  }

  private async open(
    socket: WebSocket,
    hello: Extract<ClientFrame, { type: 'hello' }>,
  ): Promise<Connection | null> {
    if (hello.version !== PROTOCOL_VERSION) {
      socket.close(CloseCode.unsupportedVersion, 'Update the app');
      return null;
    }
    const user = await this.options.auth.authenticate(hello.token);
    if (!user) {
      socket.close(CloseCode.unauthorized, 'Session expired');
      return null;
    }
    const directory = await this.options.workspace.directoryFor(user.id);
    if (socket.readyState !== socket.OPEN) return null;

    const connection: Connection = {
      socket,
      user,
      channelIds: directory.channels.map((channel) => channel.id),
      cursor: hello.cursor,
      pumping: false,
      pumpAgain: false,
    };
    this.connections.add(connection);
    send(socket, {
      type: 'welcome',
      serverTime: Date.now(),
      user,
      ...directory,
      onlineUserIds: this.onlineUserIds(),
    });
    this.broadcastPresence();
    void this.pump(connection);
    return connection;
  }

  private async receive(connection: Connection, frame: ClientFrame): Promise<void> {
    if (frame.type === 'push') {
      const outcome = await this.options.workspace.apply(connection.user, frame.ops);
      send(connection.socket, { type: 'ack', results: outcome.results });
      if (outcome.changed) this.notify();
      outcome.newMessages.forEach(this.options.onMessage);
    } else if (frame.type === 'typing' && connection.channelIds.includes(frame.channelId)) {
      for (const other of this.connections) {
        if (other.user.id !== connection.user.id && other.channelIds.includes(frame.channelId)) {
          send(other.socket, {
            type: 'typing',
            channelId: frame.channelId,
            userId: connection.user.id,
          });
        }
      }
    }
  }

  /**
   * Sends everything after the connection's cursor. Catching up and live delivery
   * share this one path, so a client can never see events out of order or miss one.
   */
  private async pump(connection: Connection): Promise<void> {
    if (connection.pumping) {
      connection.pumpAgain = true;
      return;
    }
    connection.pumping = true;
    try {
      let more = true;
      while (more && connection.socket.readyState === connection.socket.OPEN) {
        connection.pumpAgain = false;
        const events = await this.options.workspace.eventsAfter(
          connection.cursor,
          connection.channelIds,
          EVENTS_PER_PAGE,
        );
        const fullPage = events.length === EVENTS_PER_PAGE;
        await sendAndWait(connection.socket, { type: 'events', events, upToDate: !fullPage });
        connection.cursor = events.at(-1)?.seq ?? connection.cursor;
        more = fullPage || connection.pumpAgain;
      }
    } catch (error) {
      this.options.log.error({ err: error }, 'could not deliver events');
      connection.socket.close(1011, 'Server error');
    } finally {
      connection.pumping = false;
    }
  }

  private onlineUserIds(): string[] {
    return [...new Set([...this.connections].map((connection) => connection.user.id))];
  }

  private broadcastPresence(): void {
    const onlineUserIds = this.onlineUserIds();
    for (const { socket } of this.connections) send(socket, { type: 'presence', onlineUserIds });
  }

  private checkHeartbeats(): void {
    for (const socket of this.sockets) {
      if (!this.alive.has(socket)) {
        socket.terminate();
        continue;
      }
      this.alive.delete(socket);
      socket.ping();
    }
  }
}

function parseFrame(data: RawData): ClientFrame | null {
  try {
    return clientFrameSchema.parse(JSON.parse((data as Buffer).toString()));
  } catch {
    return null;
  }
}

function send(socket: WebSocket, frame: ServerFrame): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
}

function sendAndWait(socket: WebSocket, frame: ServerFrame): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.send(JSON.stringify(frame), (error) => (error ? reject(error) : resolve()));
  });
}
