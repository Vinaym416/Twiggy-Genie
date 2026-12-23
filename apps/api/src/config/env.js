import { z } from 'zod';

const optionalUrl = z
  .string()
  .trim()
  .url()
  .or(z.literal(''))
  .default('');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  // Number of trusted reverse-proxy hops in front of Express. Set to 1 when
  // the host terminates TLS and forwards to the app (e.g. Render/Caddy).
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: z.string().trim().min(1),
  WEB_ORIGIN: z.string().trim().url().default('http://localhost:5173'),
  // Optional; when omitted it is derived from PORT below.
  MCP_INTERNAL_URL: optionalUrl,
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

  const config = { ...result.data };
  if (!config.MCP_INTERNAL_URL) {
    config.MCP_INTERNAL_URL = `http://127.0.0.1:${config.PORT}/mcp`;
  }
  return config;
}
