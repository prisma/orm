/**
 * Collection names that begin with `prisma_` are Prisma's (ADR 338), so a MongoDB project may not declare one. A release leaves alone a collection that a later one added for Prisma, which it knows by a mark in the validator (ADR 339). Any other collection of such a name is the project's own.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  runDbInit,
  runDbSchema,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  selfEmitMigration,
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

  describe('a collection that a later release added for Prisma', () => {
    /** A project at its contract, in a database to which a later release has added `prisma_later`. */
    async function setupLater(dataLoss: string) {
      const { ctx, db, storeIn } = await setup('locks');
      expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'first db update');
      await db.collection<{ _id: number; policies: object }>('prisma_config').insertOne({
        _id: 1,
        policies: {
          change: ['migrate', 'reconcile'],
          dataProtection: { dataLoss, accessWidening: 'access-widening-with-consent' },
        },
      });
      await db.createCollection('prisma_later', {
        validator: {
          $jsonSchema: {
            bsonType: 'object',
            additionalProperties: false,
            properties: { _id: { bsonType: 'int' }, _prisma: { bsonType: ['null', 'bool'] } },
          },
        },
      });
      await db.collection<{ _id: number }>('prisma_later').insertOne({ _id: 1 });
      return { ctx, db, storeIn };
    }

    it.each(['data-loss-with-consent', 'data-loss-permitted'])(
      'is left alone by every command, under %s',
      async (dataLoss) => {
        const { ctx, db } = await setupLater(dataLoss);

        const update = await runDbUpdate(ctx, ['--no-interactive', '--json']);
        const init = await runDbInit(ctx, ['--no-interactive', '--json']);
        const strict = await runDbVerify(ctx, ['--strict', '--json']);
        const schema = await runDbSchema(ctx, ['--json']);

        expect(parseJsonOutput(update)).toMatchObject({ operations: [] });
        for (const [what, run] of Object.entries({ update, init, strict, schema })) {
          expectSuccess(run, what);
          expect(run.stdout, what).not.toContain('prisma_later');
        }
        expect(await db.collection('prisma_later').countDocuments()).toBe(1);
      },
    );

    it.each(['prisma_later', 'prisma_config'])(
      'db sign and db verify report %s as missing when the contract declares it',
      async (collection) => {
        const { ctx, storeIn } = await setupLater('data-loss-with-consent');
        await storeIn(collection);

        const runs = {
          sign: await runDbSign(ctx, ['--json']),
          verify: await runDbVerify(ctx, ['--schema-only', '--json']),
        };

        for (const [what, run] of Object.entries(runs)) {
          expect(run.exitCode, what).not.toBe(0);
          expect(run.stdout, what).toContain(collection);
          expect(run.stdout, what).toMatch(/missing/i);
        }
      },
    );
  });

  it("db migrate refuses the old migrations of a project's own collection of the same name, and changes nothing", async () => {
    const { ctx, db, storeIn } = await setup('locks');
    const migrationsDir = join(ctx.testDir, 'migrations/app');
    /** Plans a migration, and writes it as one of the time when the project's collection was `prisma_locks`. */
    const planAsPrismaLocks = async (name: string, from: string) => {
      const before = existsSync(migrationsDir) ? readdirSync(migrationsDir) : [];
      expectSuccess(
        await planMigrationAndSelfEmit(ctx, ['--name', name, '--from', from]),
        `plan ${name}`,
      );
      const dirName = readdirSync(migrationsDir).find(
        (entry) => !before.includes(entry) && entry.endsWith(name),
      );
      const file = join(migrationsDir, dirName ?? '', 'migration.ts');
      const source = readFileSync(file, 'utf-8');
      writeFileSync(file, source.replaceAll(/(['"])locks\1/g, "'prisma_locks'"), 'utf-8');
      expect(readFileSync(file, 'utf-8')).toContain("'prisma_locks'");
      const emitted = await selfEmitMigration(ctx, ['--dir', join(migrationsDir, dirName ?? '')]);
      expect(emitted.exitCode, emitted.stderr).toBe(0);
      return dirName ?? '';
    };
    const first = await planAsPrismaLocks('create_locks', '@empty');
    await storeIn('app_locks');
    await planAsPrismaLocks('rename_locks', first);
    await db.createCollection('prisma_locks', {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          properties: { _id: { bsonType: 'int' }, _prisma: { bsonType: ['null', 'bool'] } },
        },
      },
    });
    await db.collection<{ _id: number }>('prisma_locks').insertOne({ _id: 1 });

    const refused = await runMigrate(ctx, ['--json']);

    expect(engineError(refused)).toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      nextActions: [
        { kind: 'edit-file' },
        { kind: 'run-command' },
        { kind: 'user-choice' },
        { kind: 'open-url' },
      ],
      meta: { collection: 'prisma_locks', spaceId: 'app' },
    });
    expect(await db.collection('prisma_locks').find().toArray()).toEqual([{ _id: 1 }]);
    expect(await db.listCollections({ name: { $in: ['locks', 'app_locks'] } }).toArray()).toEqual(
      [],
    );
  });

  it("a project's own one that no contract declares is an ordinary collection", async () => {
    const { ctx, db } = await setup('locks');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'first db update');
    await db.collection('prisma_locks').insertOne({ name: 'kept' });

    const update = await runDbUpdate(ctx, ['--no-interactive', '--json']);
    const strict = await runDbVerify(ctx, ['--strict', '--json']);

    expect(engineError(update)).toMatchObject({ code: 'CLI.CONSENT_REQUIRED' });
    expect(strict.exitCode).not.toBe(0);
    expect(strict.stdout).toContain('prisma_locks');
    expect(await db.collection('prisma_locks').countDocuments()).toBe(1);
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
      expect(await db.collection('app_locks').find().toArray()).toMatchObject([{ name: 'kept' }]);
    },
  );

  it('says to rename a collection that the application made itself before db update drops it, and keeps its documents', async () => {
    const { ctx, db } = await setup('locks');
    /** The contract with a new model, stored in `collection`. */
    const storeBookingsIn = async (collection: string) => {
      const booking = `\nmodel Booking {\n  id   ObjectId @id @map("_id")\n  name String\n\n  @@map("${collection}")\n}\n`;
      writeFileSync(join(ctx.testDir, 'contract.prisma'), `${LOCK_IN('locks')}${booking}`, 'utf-8');
      expectSuccess(await runContractEmit(ctx), `contract emit with ${collection}`);
    };
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'first db update');
    await db.collection('prisma_bookings').insertOne({ name: 'kept' });
    await storeBookingsIn('prisma_bookings');

    const refused = await runDbUpdate(ctx, ['--no-interactive', '--json']);

    expect(engineError(refused)?.meta).toMatchObject({
      conflicts: [
        {
          why: expect.stringMatching(
            /The database has a collection "prisma_bookings" that is not Prisma's, .* Do not run this command again yet, .* rename it by hand/,
          ),
        },
      ],
    });
    await storeBookingsIn('app_bookings');
    await db.collection('prisma_bookings').rename('app_bookings');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update after the rename');
    expect(await db.collection('app_bookings').find().toArray()).toMatchObject([{ name: 'kept' }]);
  });

  it('a project that comes from Prisma 6 signs its database, maps the model to another name, and db update renames the collection', async () => {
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
    await db.collection('prisma_locks').insertOne({ name: 'kept' });
    await db
      .collection('prisma_locks')
      .createIndex({ name: 1 }, { unique: true, name: 'prisma_locks_name_key' });
    await storeIn('prisma_locks');

    expectSuccess(await runDbSign(ctx, []), 'db sign');
    expectSuccess(await runDbVerify(ctx, []), 'db verify');
    const refused = await runDbUpdate(ctx, ['--no-interactive', '--json']);
    expect(engineError(refused)).toMatchObject({ code: 'MIGRATION.PLANNING_FAILED' });

    await storeIn('app_locks');
    expectSuccess(await runDbUpdate(ctx, ['--no-interactive']), 'db update with the new name');

    expect(await db.collection('app_locks').find().toArray()).toMatchObject([{ name: 'kept' }]);
    expect((await db.collection('app_locks').indexes()).map(({ name }) => name)).toEqual([
      '_id_',
      'app_locks_name_key',
    ]);
    expect(await db.listCollections({ name: 'prisma_locks' }).toArray()).toEqual([]);
    expectSuccess(await runDbVerify(ctx, []), 'db verify after the rename');
  });
});
