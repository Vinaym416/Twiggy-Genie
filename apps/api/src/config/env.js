import { z } from 'zod';

const optionalUrl = z
  .string()
  .trim()
  .url()
  .or(z.literal(''))
  .default('');

const MODEL_PROVIDER_HOSTS = new Set([
  'api.groq.com',
  'openrouter.ai',
  'localhost',
  '127.0.0.1',
  '[::1]',
]);

export const envSchema = z
  .object({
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
    WEB_ORIGINS: z.string().trim().default(''),
    // Optional; when omitted it is derived from PORT below.
    MCP_INTERNAL_URL: optionalUrl,
    TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(24),
    WEB_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(168),
    MODEL_MODE: z.enum(['rules', 'llm']).default('rules'),
    MODEL_BASE_URL: optionalUrl,
    MODEL_NAME: z.string().trim().default(''),
    MODEL_API_KEY: z.string().default(''),
    MODEL_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(0).default(0),
    MODEL_TIMEOUT_MS: z.coerce.number().int().min(100).max(120000).default(8000),
    // Only deterministic rules fallback is supported; never fall back to a paid model.
    MODEL_FALLBACK_MODE: z.enum(['rules']).default('rules'),
  })
  .superRefine((config, ctx) => {
    for (const [index, value] of config.WEB_ORIGINS.split(',').entries()) {
      const origin = value.trim();
      if (!origin) continue;
      try {
        const url = new URL(origin);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
          throw new Error('invalid origin');
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['WEB_ORIGINS'],
          message: `entry ${index + 1} must be a valid HTTP or HTTPS origin`,
        });
      }
    }
    if (!config.MODEL_BASE_URL) return;
    let url;
    try {
      url = new URL(config.MODEL_BASE_URL);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MODEL_BASE_URL'],
        message: 'must be a valid URL',
      });
      return;
    }
    const host = url.hostname.toLowerCase();
    const isLocal =
      host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    if (!MODEL_PROVIDER_HOSTS.has(host)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MODEL_BASE_URL'],
        message: 'host is not an allowlisted free-provider endpoint',
      });
    }
    if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MODEL_BASE_URL'],
        message: 'must use HTTPS (HTTP is allowed only for localhost)',
      });
    }
    if (url.username || url.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MODEL_BASE_URL'],
        message: 'must not include credentials',
      });
    }
    if (/\/chat\/completions\/?$/.test(url.pathname)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MODEL_BASE_URL'],
        message: 'must exclude /chat/completions',
      });
    }
  });

  export function resolveWebOrigins(config) {
    return [...new Set([config.WEB_ORIGIN, ...config.WEB_ORIGINS.split(',')]
      .map((origin) => origin.trim())
      .filter(Boolean)
      .map((origin) => new URL(origin).origin))];
  }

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
