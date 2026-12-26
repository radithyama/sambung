import { resolve } from 'node:path';
import { z } from 'zod';

const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');
const optionalText = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  DATABASE_URL: optionalText,
  DATA_DIR: z.string().default('./data'),
  DEMO_MODE: booleanFlag.optional(),
  DEMO_PASSWORD: z.string().min(8).default('sambung-demo'),
  ANTHROPIC_API_KEY: optionalText,
  AGENT_MODEL: z.string().default('claude-haiku-5-5'),
  LOG_LEVEL: z.string().default('info'),
});

export interface Config {
  host: string;
  port: number;
  databaseUrl: string | undefined;
  dataDir: string;
  /** Null turns sample accounts off. */
  demoPassword: string | null;
  anthropicApiKey: string | undefined;
  agentModel: string;
  logLevel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.parse(env);
  const production = parsed.NODE_ENV === 'production';
  if (production && parsed.DEMO_MODE) {
    throw new Error('DEMO_MODE publishes a shared password, so it cannot be used in production.');
  }
  return {
    host: parsed.HOST,
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    dataDir: resolve(parsed.DATA_DIR),
    demoPassword: (parsed.DEMO_MODE ?? !production) ? parsed.DEMO_PASSWORD : null,
    anthropicApiKey: parsed.ANTHROPIC_API_KEY,
    agentModel: parsed.AGENT_MODEL,
    logLevel: parsed.LOG_LEVEL,
  };
}
