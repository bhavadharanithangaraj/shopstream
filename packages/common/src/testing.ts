import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import mongoose, { type ConnectOptions } from 'mongoose';

/**
 * Test database helper (used by every service's tests; not part of the runtime build).
 *
 * - If MONGO_TEST_URL is set (env var or the repo's .env), tests use that MongoDB replica set
 *   with a fresh, randomly named database per test file. On Windows with Smart App Control
 *   this is the Docker Mongo (`docker compose up -d mongo`), because the downloaded mongod.exe is blocked.
 * - Otherwise (e.g. GitHub Actions on Linux) an in-memory MongoDB replica set is started.
 */
let stopServer: (() => Promise<unknown>) | undefined;

function mongoTestUrl(): string | undefined {
  if (process.env.MONGO_TEST_URL) return process.env.MONGO_TEST_URL;
  try {
    const env = parseEnv(readFileSync(path.join(__dirname, '..', '..', '..', '.env'), 'utf8'));
    return env.MONGO_TEST_URL;
  } catch {
    return undefined;
  }
}

export async function startTestDb(): Promise<void> {
  const external = mongoTestUrl();
  const dbName = `test_${randomUUID().replaceAll('-', '')}`;
  // MongoDB driver 7 loads "os" with a dynamic import(), which Jest's sandbox doesn't allow.
  // Handing the driver the module directly avoids that (only needed under Jest).
  const options = { dbName, runtimeAdapters: { os } } as ConnectOptions;
  if (external) {
    await mongoose.connect(external, options);
  } else {
    // require (not import()) because Jest's CommonJS sandbox rejects dynamic import() without a Node flag.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { MongoMemoryReplSet } = require('mongodb-memory-server') as typeof import('mongodb-memory-server');
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    stopServer = () => replSet.stop();
    await mongoose.connect(replSet.getUri(), options);
  }
  await mongoose.syncIndexes();
}

export async function clearTestDb(): Promise<void> {
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

export async function stopTestDb(): Promise<void> {
  await mongoose.connection.db?.dropDatabase();
  await mongoose.disconnect();
  await stopServer?.();
}
