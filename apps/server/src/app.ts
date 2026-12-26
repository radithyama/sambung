import type { AddressInfo } from 'node:net';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { WebSocketServer } from 'ws';
import { loginRequestSchema, PROTOCOL_VERSION, type ServerInfo } from '@sambung/shared';
import { Auth } from './auth.js';
import type { Database } from './db.js';
import { DEMO_USERS } from './demo.js';
import { Hub } from './hub.js';
import { TaskAgent } from './agent/taskAgent.js';
import type { TaskExtractor } from './agent/types.js';
import { Workspace } from './workspace.js';

const MAX_FRAME_BYTES = 1024 * 1024;

export interface AppOptions {
  db: Database;
  extractor: TaskExtractor;
  demoPassword: string | null;
  logLevel?: string;
}

export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: options.logLevel ?? 'info',
      redact: ['req.headers.authorization'],
    },
    bodyLimit: 16 * 1024,
  });
  const auth = new Auth(options.db);
  const workspace = new Workspace(options.db);
  const agent = new TaskAgent({
    workspace,
    extractor: options.extractor,
    log: app.log,
    onSuggestion: () => hub.notify(),
  });
  const hub = new Hub({
    auth,
    workspace,
    log: app.log,
    onMessage: (message) => agent.enqueue(message),
  });

  await app.register(helmet);
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });

  app.get('/healthz', async () => {
    await options.db.query('SELECT 1');
    return { status: 'ok' };
  });

  app.get('/v1/info', (): ServerInfo => ({
    name: 'sambung',
    version: PROTOCOL_VERSION,
    demo: options.demoPassword
      ? {
          password: options.demoPassword,
          accounts: DEMO_USERS.map(({ username, displayName }) => ({ username, displayName })),
        }
      : null,
  }));

  app.post(
    '/v1/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = loginRequestSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
      const session = await auth.login(body.data.username, body.data.password);
      return session ?? reply.code(401).send({ error: 'invalid_credentials' });
    },
  );

  app.post('/v1/logout', async (request, reply) => {
    const token = request.headers.authorization?.replace(/^Bearer /, '');
    if (token) await auth.logout(token);
    return reply.code(204).send();
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  app.server.on('upgrade', (request, socket, head) => {
    // The desktop app never sends an Origin header. Browsers always do, so
    // refusing it stops web pages from reaching a server on this computer.
    if (request.url !== '/v1/socket' || request.headers.origin) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => hub.accept(ws));
  });

  app.addHook('preClose', async () => {
    hub.close();
    sockets.close();
    await agent.close();
  });
  return app;
}

export function listeningUrl(app: FastifyInstance): string {
  const { port } = app.server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}
