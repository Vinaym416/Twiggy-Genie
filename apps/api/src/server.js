import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { prisma } from './db/client.js';
import { createLogger } from './logger.js';

export { loadConfig } from './config/env.js';

export function startServer({ env = process.env } = {}) {
  const config = loadConfig(env);
  const logger = createLogger(config);
  const app = createApp({ logger, config });

  const server = app.listen(config.PORT, config.HOST, () => {
    logger.info({ host: config.HOST, port: config.PORT }, 'Twiggy API listening');
  });

  const shutdown = (signal) => {
    logger.info({ signal }, 'Shutting down');
    server.close(async (err) => {
      try {
        await prisma.$disconnect();
      } catch (disconnectErr) {
        logger.error(
          {
            error_name:
              typeof disconnectErr?.name === 'string'
                ? disconnectErr.name.slice(0, 64)
                : 'Error',
          },
          'Error disconnecting from database'
        );
      }
      if (err) {
        logger.error(
          {
            error_name:
              typeof err?.name === 'string' ? err.name.slice(0, 64) : 'Error',
          },
          'Error during shutdown'
        );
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
