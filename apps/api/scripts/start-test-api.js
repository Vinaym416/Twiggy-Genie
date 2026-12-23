import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { configureTestDatabase } from '../support/db-setup.js';

// Starts the API against the guarded isolated test/demo database so the
// standalone MCP acceptance script (and MCP Inspector) can connect from
// another terminal without ever using the default development database.
const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(apiDir, '.env') });

const databaseUrl = configureTestDatabase();
const databaseName = decodeURIComponent(
  new URL(databaseUrl).pathname.replace(/^\/+/, '')
);

const { prisma } = await import('../src/db/client.js');
const { ensureCatalogueSeeded } = await import('../support/catalogue.js');
const { startServer } = await import('../src/server.js');

try {
  await ensureCatalogueSeeded(prisma);
  console.log(
    `Twiggy test API starting against database "${databaseName}" (never twiggy_dev).`
  );
  const { server } = startServer();
  server.on('error', (err) => {
    console.error(`Test API server error: ${err?.message ?? err}`);
    process.exit(1);
  });
} catch (err) {
  console.error(`Unable to start test API: ${err?.message ?? err}`);
  process.exit(1);
}
