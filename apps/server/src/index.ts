import { join } from 'node:path';
import { createExtractor } from './agent/createExtractor.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { migrate, openEmbedded, openPostgres } from './db.js';
import { seedDemo } from './demo.js';

try {
  process.loadEnvFile();
} catch {
  // Every setting has a default, so a .env file is optional.
}

const config = loadConfig();
const db = config.databaseUrl
  ? openPostgres(config.databaseUrl)
  : await openEmbedded(join(config.dataDir, 'postgres'));

await migrate(db);
if (config.demoPassword) await seedDemo(db, config.demoPassword);

const extractor = createExtractor(config);
const app = await createApp({
  db,
  extractor,
  demoPassword: config.demoPassword,
  logLevel: config.logLevel,
});
await app.listen({ host: config.host, port: config.port });
app.log.info({ taskFinder: extractor.name, demo: config.demoPassword !== null }, 'ready');

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await app.close();
  await db.close();
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
