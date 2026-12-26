import { WebSocket } from 'ws';
import {
  PROTOCOL_VERSION,
  serverFrameSchema,
  type ClientFrame,
  type Operation,
  type ServerEvent,
  type ServerFrame,
} from '@sambung/shared';

/** A bare protocol client for testing the server. */
export class TestClient {
  readonly frames: ServerFrame[] = [];
  closeCode: number | null = null;
  private readonly waiters = new Set<() => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.on('message', (data) => {
      this.frames.push(serverFrameSchema.parse(JSON.parse((data as Buffer).toString())));
      this.waiters.forEach((check) => check());
    });
    socket.on('close', (code) => {
      this.closeCode = code;
      this.waiters.forEach((check) => check());
    });
  }

  static async open(baseUrl: string): Promise<TestClient> {
    const socket = new WebSocket(`${baseUrl.replace('http', 'ws')}/v1/socket`);
    const client = new TestClient(socket);
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    return client;
  }

  static async signIn(baseUrl: string, token: string, cursor = 0): Promise<TestClient> {
    const client = await TestClient.open(baseUrl);
    client.send({ type: 'hello', version: PROTOCOL_VERSION, token, cursor });
    await client.until(() => client.frames.some((f) => f.type === 'events' && f.upToDate));
    return client;
  }

  get events(): ServerEvent[] {
    return this.frames.flatMap((frame) => (frame.type === 'events' ? frame.events : []));
  }

  send(frame: ClientFrame): void {
    this.socket.send(JSON.stringify(frame));
  }

  async push(...ops: Operation[]): Promise<Extract<ServerFrame, { type: 'ack' }>['results']> {
    const acks = () => this.frames.filter((frame) => frame.type === 'ack');
    const before = acks().length;
    this.send({ type: 'push', ops });
    await this.until(() => acks().length > before);
    return acks().at(-1)!.results;
  }

  until(condition: () => boolean, timeoutMs = 4000): Promise<void> {
    if (condition()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(check);
        reject(new Error('Timed out waiting for the server'));
      }, timeoutMs);
      const check = () => {
        if (!condition()) return;
        clearTimeout(timer);
        this.waiters.delete(check);
        resolve();
      };
      this.waiters.add(check);
    });
  }

  close(): void {
    this.socket.close();
  }
}
