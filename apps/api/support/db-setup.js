import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function configureTestDatabase() {
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    throw new Error('DATABASE_URL is required to configure the test database');
  }

  const url = new URL(baseUrl);
  url.pathname = '/twiggy_test';
  process.env.DATABASE_URL = url.toString();

  const require = createRequire(import.meta.url);
  const prismaPackage = require.resolve('prisma/package.json');
  const prismaCli = path.join(path.dirname(prismaPackage), 'build', 'index.js');
  const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: 'pipe',
  });

  return process.env.DATABASE_URL;
}
