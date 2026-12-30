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

  it('a project that comes from Prisma 6 follows what db sign says, and signs with its documents', async () => {
    const { ctx, db } = await setup('locks');
    const config = readFileSync(
      join(fixtureAppDir, 'fixtures/mongo-cli-journeys/prisma.config.prisma6.ts'),
      'utf-8',
    );
    const url = new URL(replSet.getUri());
    url.pathname = `/${db.databaseName}`;
    writeFileSync(
      ctx.configPath,
      config.replace('{{DB_URL}}', () => url.toString()),
      'utf-8',
    );
    const storeIn = async (collection: string) => {
      writeFileSync(
        join(ctx.testDir, 'schema.prisma'),
        `datasource db {\n  provider = "mongodb"\n  url      = env("DATABASE_URL")\n}\n\nmodel Lock {\n  id   String @id @default(auto()) @map("_id") @db.ObjectId\n  name String @unique\n\n  @@map("${collection}")\n}\n`,
        'utf-8',
      );
      expectSuccess(await runContractEmit(ctx), `contract emit with ${collection}`);
    };
    const indexIn = (collection: string) =>
      db
        .collection(collection)
        .createIndex({ name: 1 }, { unique: true, name: 'prisma_locks_name_key' });
    await db.collection('prisma_locks').insertOne({ name: 'kept' });
    await indexIn('prisma_locks');
    await storeIn('prisma_locks');

    const refused = await runDbSign(ctx, []);

    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain('missing: prisma_locks. The database has this collection');
    expect(refused.stderr).toContain('still runs with Prisma 6');

    await storeIn('app_locks');
    await db.collection('prisma_locks').rename('app_locks');
    const oldIndexName = await runDbSign(ctx, []);
    expect(oldIndexName.exitCode).not.toBe(0);
    expect(oldIndexName.stderr).toContain('mismatch: app_locks/index:app_locks_name_key');
    expect(oldIndexName.stderr).toContain('db update');

    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update after the rename');
    expect((await db.collection('app_locks').indexes()).map(({ name }) => name)).toEqual([
      '_id_',
      'app_locks_name_key',
    ]);
    expectSuccess(await runDbSign(ctx, []), 'db sign after db update');
    expectSuccess(await runDbVerify(ctx, []), 'db verify after the rename');
    expect(await db.collection('app_locks').find().toArray()).toMatchObject([{ name: 'kept' }]);
  });

  it('db verify sends the owner of a collection prisma_config to db sign, which says how to move it and changes nothing', async () => {
    const { ctx, db } = await setup('prisma_config');
    await db.collection('prisma_config').insertOne({ name: 'kept' });

    const verify = await runDbVerify(ctx, ['--schema-only']);
    const sign = await runDbSign(ctx, []);

    expect(verify.exitCode).not.toBe(0);
    expect(verify.stderr).toContain(
      "If the documents in it are your application's, run `prisma db sign` first",
    );
    expect(sign.exitCode).not.toBe(0);
    expect(sign.stderr).toContain('prisma_config');
    expect(sign.stderr).toContain('renameCollection');
    expect((await db.listCollections().toArray()).map(({ name }) => name)).toEqual([
      'prisma_config',
    ]);
    expect(await db.collection('prisma_config').find().toArray()).toMatchObject([{ name: 'kept' }]);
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

  it.each([
    { command: 'db update', run: runDbUpdate },
    { command: 'db init', run: runDbInit },
  ])(
    '$command says to rename the collection before it runs again, on a database with no signature',
    async ({ run }) => {
      const { ctx, db, storeIn } = await setup('locks');
      expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'first db update');
      await db.collection('locks').rename('prisma_locks');
      await db.collection('prisma_locks').insertOne({ name: 'kept' });
      await db.collection<{ _id: string }>('prisma_signatures').deleteOne({ _id: 'app' });
      await storeIn('prisma_locks');

      const refused = await run(ctx, ['--no-interactive', '--json']);

      const why = engineError(refused)?.meta?.['conflicts'];
      expect(JSON.stringify(why)).toMatch(
        /do not run this command again yet: .* Stop every write to .* Then rename the collection: .* Then run this command again/,
      );
      await storeIn('app_locks');
      await db.collection('prisma_locks').rename('app_locks');
      const again = await run(ctx, ['--no-interactive', '--json']);
      expectSuccess(again, 'the command after the rename');
      expect(again.stdout).not.toContain('MIGRATION.COLLECTION_NOT_READ');
      expect(await db.collection('app_locks').find().toArray()).toMatchObject([{ name: 'kept' }]);
    },
  );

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
