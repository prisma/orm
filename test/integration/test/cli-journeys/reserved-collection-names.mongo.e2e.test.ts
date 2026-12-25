/**
 * Collection names that begin with `prisma_` are Prisma's (ADR 338): a MongoDB project leaves alone one it does not know, which a later release may have added, and may not declare one.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

function expectSuccess(run: EngineCommandResult, what: string): void {
  expect(run.exitCode, `${what}: ${run.stdout}\n${run.stderr}`).toBe(0);
}

describe('Journey: MongoDB collection names that begin with prisma_', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let databases = 0;
  const created = new Set<string>();

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  afterEach(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    created.clear();
  });

  afterAll(async () => {
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  /** A project whose model `Lock` is stored in `collection`. */
  async function setup(collection: string) {
    databases += 1;
    const dbName = `reserved_names_${databases}`;
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(fixtureAppDir, `test-mongo-reserved-names-${Date.now()}-${databases}`);
    created.add(testDir);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir,
    };
    const storeIn = async (name: string) => {
      writeFileSync(
        join(testDir, 'contract.prisma'),
        `// use prisma-8\n\nmodel Lock {\n  id   ObjectId @id @map("_id")\n  name String\n\n  @@map("${name}")\n}\n`,
        'utf-8',
      );
      expectSuccess(await runContractEmit(ctx), `contract emit with ${name}`);
    };
    await storeIn(collection);
    return { ctx, db: client.db(dbName), storeIn };
  }

  it('no command plans to drop an unknown one, or reports it', async () => {
    const { ctx, db } = await setup('locks');
    await db.createCollection('prisma_later', {
      validator: { $jsonSchema: { bsonType: 'object' } },
    });
    await db.collection('prisma_later').insertOne({ kept: true });

    const update = await runDbUpdate(ctx, ['--no-interactive', '--json']);
    const strict = await runDbVerify(ctx, ['--strict', '--json']);

    expectSuccess(update, 'db update');
    expect(parseJsonOutput(update)).toMatchObject({
      operations: [{ label: 'Create collection locks' }],
    });
    expectSuccess(strict, 'db verify --strict');
    expect(strict.stdout).not.toContain('prisma_later');
    expect(await db.collection('prisma_later').countDocuments()).toBe(1);
  });

  it('refuses a contract that declares one', async () => {
    const { ctx } = await setup('prisma_locks');

    const update = await runDbUpdate(ctx, ['--no-interactive', '--json']);

    expect(engineError(update)).toMatchObject({
      code: 'MIGRATION.PLANNING_FAILED',
      meta: {
        conflicts: [
          {
            kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
            summary:
              'Collection "prisma_locks" of this contract takes a name reserved for Prisma\'s own collections.',
          },
        ],
      },
    });
  });
});
