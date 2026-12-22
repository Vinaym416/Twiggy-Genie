import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEST_DATABASE_NAME = 'twiggy_test';
export const ALLOW_DEMO_DB_FLAG = 'TWIGGY_ALLOW_DESIGNATED_DEMO_DB';
export const DESIGNATED_DEMO_DB_ENV = 'TWIGGY_DESIGNATED_DEMO_DATABASE';
export const DEFAULT_DESIGNATED_DEMO_DATABASE = 'twiggy_demo';

function databaseNameFromUrl(url) {
  return decodeURIComponent(url.pathname.replace(/^\/+/, ''));
}

function designatedDemoDatabase(env = process.env) {
  const configured =
    typeof env[DESIGNATED_DEMO_DB_ENV] === 'string'
      ? env[DESIGNATED_DEMO_DB_ENV].trim()
      : '';
  return configured || DEFAULT_DESIGNATED_DEMO_DATABASE;
}

// Pure URL validation used by the test bootstrap and fixture seeder so no test
// can accidentally write to the development/user database. Targeting a
// designated demo database requires BOTH an explicit TEST_DATABASE_URL and the
// TWIGGY_ALLOW_DESIGNATED_DEMO_DB=1 opt-in, and the database name must match
// the designated demo name (twiggy_demo by default).
export function validateTestDatabaseUrl(
  urlString,
  {
    allowDesignatedDemo = false,
    designatedDemo = DEFAULT_DESIGNATED_DEMO_DATABASE,
  } = {}
) {
  if (typeof urlString !== 'string' || urlString.trim() === '') {
    throw new Error('DATABASE_URL or TEST_DATABASE_URL is required for tests');
  }

  let url;
  try {
    url = new URL(urlString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL');
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must use the postgresql:// protocol');
  }

  const dbName = databaseNameFromUrl(url);
  if (!dbName) {
    throw new Error('DATABASE_URL must include a database name');
  }

  if (dbName !== TEST_DATABASE_NAME) {
    const isDesignatedDemo =
      allowDesignatedDemo &&
      typeof designatedDemo === 'string' &&
      designatedDemo.length > 0 &&
      dbName === designatedDemo;
    if (!isDesignatedDemo) {
      throw new Error(
        `Refusing to run tests against non-test database "${dbName}". ` +
          `Use "${TEST_DATABASE_NAME}", or explicitly target the designated demo ` +
          `database "${designatedDemo}" with TEST_DATABASE_URL and ` +
          `${ALLOW_DEMO_DB_FLAG}=1 (optionally set ${DESIGNATED_DEMO_DB_ENV}).`
      );
    }
  }

  return url;
}

export function assertTestDatabase(
  urlString = process.env.DATABASE_URL,
  env = process.env
) {
  const allowDesignatedDemo = env[ALLOW_DEMO_DB_FLAG] === '1';
  const designatedDemo = designatedDemoDatabase(env);
  const url = validateTestDatabaseUrl(urlString, {
    allowDesignatedDemo,
    designatedDemo,
  });
  return databaseNameFromUrl(url);
}

export function configureTestDatabase(env = process.env) {
  const baseUrl = env.TEST_DATABASE_URL || env.DATABASE_URL;
  if (!baseUrl) {
    throw new Error(
      'DATABASE_URL or TEST_DATABASE_URL is required to configure the test database'
    );
  }

  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL');
  }

  // Unless an explicit test URL is provided, derive the isolated twiggy_test
  // URL from the configured server URL so tests never touch twiggy_dev.
  if (!env.TEST_DATABASE_URL) {
    url.pathname = `/${TEST_DATABASE_NAME}`;
  }

  const allowDesignatedDemo = env[ALLOW_DEMO_DB_FLAG] === '1';
  const designatedDemo = designatedDemoDatabase(env);
  const validated = validateTestDatabaseUrl(url.toString(), {
    allowDesignatedDemo,
    designatedDemo,
  });

  process.env.DATABASE_URL = validated.toString();
  process.env.NODE_ENV = 'test';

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
