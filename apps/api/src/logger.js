import pino from 'pino';

export const LOG_REDACT_PATHS = Object.freeze([
  'authorization',
  'cookie',
  'token',
  'tokenHash',
  'password',
  'passwordHash',
  'email',
  'address',
  'addressSnapshot',
  'confirmation_id',
  'rawDescription',
  'raw_description',
  'DATABASE_URL',
  'MODEL_API_KEY',
  'headers.authorization',
  'headers.cookie',
  'req.headers.authorization',
  'req.headers.cookie',
  '*.email',
  '*.authorization',
  '*.cookie',
  '*.token',
  '*.tokenHash',
  '*.password',
  '*.passwordHash',
  '*.address',
  '*.addressSnapshot',
  '*.confirmation_id',
  '*.rawDescription',
  '*.raw_description',
  '*.DATABASE_URL',
  '*.MODEL_API_KEY',
  'err.message',
  'err.stack',
]);

export function createLogger(config, destination) {
  const options = {
    level: config?.LOG_LEVEL ?? 'info',
    redact: {
      paths: [...LOG_REDACT_PATHS],
      censor: '[REDACTED]',
    },
  };

  return destination ? pino(options, destination) : pino(options);
}
