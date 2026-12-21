import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import pino from 'pino';
import { createApp } from './app.js';

const optionalUrl = z
  .string()
  .trim()
  .url()
  .or(z.literal(''))
  .default('');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: z.string().trim().min(1),
  WEB_ORIGIN: z.string().trim().url().default('http://localhost:5173'),
  MCP_INTERNAL_URL: z.string().trim().url().default('http://127.0.0.1:3000/mcp'),
  TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(24),
  MODEL_MODE: z.enum(['rules', 'llm']).default('rules'),
  MODEL_BASE_URL: optionalUrl,
  MODEL_NAME: z.string().trim().default(''),
  MODEL_API_KEY: z.string().default(''),
  MODEL_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(0).default(0),
  MODEL_FALLBACK_MODE: z.enum(['rules', 'llm']).default('rules'),
});

export function loadConfig(env = process.env) {
  const result = envSchema.safeParse(env);

  if (!result.success) {
    const details = result.error.issues.map(
      (issue) => `- ${issue.path.join('.') || '(root)'}: ${issue.message}`
    );
    throw new Error(`Invalid environment configuration:\n${details.join('\n')}`);
  }

  return result.data;
}

export function startServer({ env = process.env } = {}) {
  const config = loadConfig(env);
  const logger = pino({ level: config.LOG_LEVEL });
  const app = createApp({ logger });

  const server = app.listen(config.PORT, config.HOST, () => {
    logger.info({ host: config.HOST, port: config.PORT }, 'Twiggy API listening');
  });

  const shutdown = (signal) => {
    logger.info({ signal }, 'Shutting down');
    server.close((err) => {
      if (err) {
        logger.error({ err }, 'Error during shutdown');
        process.exit(1);
      }
      process.exit(0);
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  return { server, config, logger };
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  try {
    startServer();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
