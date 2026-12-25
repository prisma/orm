/**
 * Collection names that begin with `prisma_` are Prisma's (ADR 338): a MongoDB project leaves alone one it does not know, which a later release may have added, and may not declare one.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  runContractEmit,
  runDbInit,
  runDbSign,
  runDbUpdate,
  runDbVerify,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const LOCK_IN = (collection: string) =>
  `// use prisma-8\n\nmodel Lock {\n  id   ObjectId @id @map("_id")\n  name String\n\n  @@map("${collection}")\n}\n`;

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
      writeFileSync(join(testDir, 'contract.prisma'), LOCK_IN(name), 'utf-8');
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

  it('db sign and db verify say that a declared one is there but not read, and to rename it', async () => {
    const { ctx, db } = await setup('prisma_locks');
    await db.collection('prisma_locks').insertOne({ name: 'kept' });

    const sign = await runDbSign(ctx, ['--json']);
    const verify = await runDbVerify(ctx, ['--schema-only', '--json']);
    const human = await runDbVerify(ctx, ['--schema-only']);

    const command = 'db.getCollection("prisma_locks").renameCollection(<new name>)';
    for (const run of [sign, verify]) {
      expect(run.exitCode).not.toBe(0);
      expect(run.stdout).toContain('Do not create it: its documents are there.');
      expect(run.stdout).toContain(JSON.stringify(command).slice(1, -1));
    }
    expect(human.stderr).toContain('missing: prisma_locks. The database has this collection');

    await db.collection('prisma_locks').rename('app_locks');
    writeFileSync(join(ctx.testDir, 'contract.prisma'), LOCK_IN('app_locks'), 'utf-8');
    expectSuccess(await runContractEmit(ctx), 'contract emit with the new name');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update after the rename');
    expectSuccess(await runDbSign(ctx, ['--json']), 'db sign after the rename');
    expect(await db.collection('app_locks').countDocuments()).toBe(1);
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

  /** A database the published release signed for `Lock` in `prisma_locks`, with a document in it, and the contract that now stores `Lock` in `app_locks`. This release refuses such a contract, so its signature and snapshot are written by hand. */
  async function setupOldName({ snapshot }: { readonly snapshot: boolean }) {
    const { ctx, db, storeIn } = await setup('locks');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'first db update');
    await db.collection('locks').rename('prisma_locks');
    await db.collection('prisma_locks').insertOne({ name: 'kept' });

    await storeIn('prisma_locks');
    const contractPath = join(ctx.outputDir, 'contract.json');
    const { storage } = JSON.parse(readFileSync(contractPath, 'utf-8'));
    await db
      .collection<{ _id: string }>('prisma_signatures')
      .updateOne({ _id: 'app' }, { $set: { storageHash: storage.storageHash } });
    if (snapshot) {
      const entry = join(ctx.testDir, 'migrations/snapshots', storage.storageHash);
      mkdirSync(entry, { recursive: true });
      copyFileSync(contractPath, join(entry, 'contract.json'));
      copyFileSync(join(ctx.outputDir, 'contract.d.ts'), join(entry, 'contract.d.ts'));
    }
    await storeIn('app_locks');
    return { ctx, db };
  }

  it('db update refuses to leave the documents behind, and its command moves them', async () => {
    const { ctx, db } = await setupOldName({ snapshot: true });

    const refused = await runDbUpdate(ctx, ['--no-interactive', '--json']);

    expect(engineError(refused)).toMatchObject({ code: 'MIGRATION.PLANNING_FAILED' });
    const command = 'db.getCollection("prisma_locks").renameCollection("app_locks")';
    expect(refused.stdout).toContain(JSON.stringify(command).slice(1, -1));
    await db.collection('prisma_locks').rename('app_locks');

    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update after the rename');
    expect(await db.collection('app_locks').find().toArray()).toMatchObject([{ name: 'kept' }]);
    expectSuccess(await runDbVerify(ctx, ['--strict']), 'db verify --strict');
  });

  it.each([
    { command: 'db update', run: runDbUpdate },
    { command: 'db init', run: runDbInit },
  ])(
    '$command warns that it does not read the old collection when it cannot tell',
    async ({ run }) => {
      const { ctx, db } = await setupOldName({ snapshot: false });

      const ran = await run(ctx, ['--no-interactive', '--json']);

      expectSuccess(ran, 'the run');
      expect(ran.stdout).toContain('MIGRATION.COLLECTION_NOT_READ');
      expect(await db.collection('prisma_locks').countDocuments()).toBe(1);
    },
  );
});
