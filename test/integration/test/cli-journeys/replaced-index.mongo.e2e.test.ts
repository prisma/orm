/**
 * A planned MongoDB migration that stops is finished by the next run, whichever of its operations it stopped after.
 *
 * R1 replaces two `@@index` by `@unique`, which keep their names, and stops at the second unique index because two documents repeat a value. R2 stops later, at a document that doesn't fit the new validator. In both, the next `db migrate` finishes once the document is corrected, although the first drop finds the new index under the name of the old one.
 *
 * S1 plans one migration with every kind of operation that the planner writes, stops it after each operation in a database of its own, and runs it again. Each database then holds what an uninterrupted run leaves. The test fails to compile when the planner gets a new kind, until the migration has one of it.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import {
  deserializeMongoOps,
  MongoMigrationRunner,
  MongoTargetContractSerializer,
} from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OpFactoryCall } from '../../../../packages/3-targets/mongo/1-target/src/core/migrations/op-factory-call';
import { createPrismaCollections } from '../mongo/prisma-collections';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  runContractEmit,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const PLANNED_KINDS: Readonly<Record<OpFactoryCall['factoryName'], true>> = {
  castField: true,
  collMod: true,
  createCollection: true,
  createIndex: true,
  dataTransform: true,
  deleteDocuments: true,
  dropCollection: true,
  dropIndex: true,
  fillField: true,
  fillStoredKey: true,
  removeStoredKey: true,
  removeStoredValue: true,
  renameCollection: true,
  renameField: true,
  renameStoredKey: true,
  replaceStoredValue: true,
  unsetField: true,
};

const EVERY_KIND_BEFORE = `// use prisma-8

enum Status {
  ACTIVE   = "active"
  PAUSED   = "paused"
  ARCHIVED = "archived"
}

type Address {
  street String
  zip    String
}

model User {
  id     ObjectId @id @map("_id")
  email  String
  phone  String
  nick   String
  legacy String?
  age    Int
  size   String
  status Status?
  home   Address

  @@index([email])
  @@index([phone])
  @@map("users")
}

model Task {
  id    ObjectId @id @map("_id")
  title String
  type  String

  @@discriminator(type)
  @@map("tasks")
}

model Bug {
  id       ObjectId @id @map("_id")
  severity String?

  @@base(Task, "bug")
}

model Epic {
  id    ObjectId @id @map("_id")
  scope String?

  @@base(Task, "epic")
}

model Post {
  id    ObjectId @id @map("_id")
  title String

  @@map("posts")
}

model Extra {
  id   ObjectId @id @map("_id")
  text String

  @@map("extras")
}
`;

const EVERY_KIND_AFTER = `// use prisma-8

enum Status {
  ACTIVE = "active"
  HALTED = "halted"
}

type Address {
  line1   String
  country String
}

model User {
  id       ObjectId @id @map("_id")
  email    String   @unique
  phone    String   @unique
  nickname String
  age      Float
  size     Int
  plan     String
  status   Status?
  home     Address

  @@map("users")
}

model Task {
  id    ObjectId @id @map("_id")
  title String
  type  String

  @@discriminator(type)
  @@map("tasks")
}

model Epic {
  id    ObjectId @id @map("_id")
  scope String?

  @@base(Task, "epic")
}

model Post {
  id    ObjectId @id @map("_id")
  title String

  @@index([title])
  @@map("articles")
}

model Fresh {
  id   ObjectId @id @map("_id")
  text String   @unique

  @@map("fresh")
}
`;

const EVERY_KIND_STATEMENTS = [
  ['--delete', 'Extra'],
  ['--delete', 'Bug'],
  ['--delete', 'User.legacy'],
  ['--rename', 'User.nick:User.nickname'],
  ['--convert', 'User.size'],
  ['--rename', 'Status.PAUSED:Status.HALTED'],
  ['--delete', 'Status.ARCHIVED'],
  ['--rename', 'Address.street:Address.line1'],
  ['--delete', 'Address.zip'],
].flat();

const EVERY_KIND_DOCUMENTS: Readonly<Record<string, readonly Document[]>> = {
  users: ['active', 'paused', 'archived'].map((status, n) => ({
    email: `${n}@example.com`,
    phone: `${n}`,
    nick: `nick ${n}`,
    legacy: 'old',
    age: n,
    size: `${n}`,
    status,
    home: { street: `street ${n}`, zip: `${n}` },
  })),
  tasks: [
    { title: 'a', type: 'bug', severity: 'high' },
    { title: 'b', type: 'epic', scope: 'all' },
  ],
  posts: [{ title: 'first' }],
  extras: [{ text: 'gone' }],
};

const usersPsl = (email: string, phone: string, rest = '') => `// use prisma-8

model User {
  id    ObjectId @id @map("_id")
  email String${email}
  phone String${phone}
${rest}
  @@map("users")
}
`;
const PLAIN = usersPsl('', '', '\n  @@index([email])\n  @@index([phone])');

describe('Journeys (MongoDB): a planned migration is finished after it stopped', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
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

  afterAll(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  function startProject(dbName: string): JourneyContext {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(
      fixtureAppDir,
      `test-mongo-replaced-index-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    const outputDir = join(testDir, 'output');
    mkdirSync(outputDir, { recursive: true });
    writeProjectManifest(testDir);
    return { testDir, configPath: writeMongoPslConfig(testDir, url.toString()), outputDir };
  }

  /** Emits `psl` and plans the migration to it. Returns the migration's directory. */
  async function plan(
    ctx: JourneyContext,
    name: string,
    psl: string,
    args: readonly string[] = [],
  ): Promise<string> {
    writeFileSync(join(ctx.testDir, 'contract.prisma'), psl, 'utf-8');
    const emitted = await runContractEmit(ctx);
    expect(emitted.exitCode, `contract emit: ${emitted.stdout}\n${emitted.stderr}`).toBe(0);
    const planned = await runMigrationPlan(ctx, ['--name', name, ...args]);
    expect(planned.exitCode, `plan ${name}: ${planned.stdout}\n${planned.stderr}`).toBe(0);
    return join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
  }

  async function indexesOf(dbName: string, collection: string): Promise<readonly string[]> {
    const indexes = await client.db(dbName).collection(collection).listIndexes().toArray();
    return indexes.map(({ name, unique }) => `${name}${unique === true ? ' unique' : ''}`).sort();
  }

  it.each([
    {
      name: 'R1: at the last index, because two documents repeat a value',
      dbName: 'replaced_index_r1',
      after: usersPsl(' @unique', ' @unique'),
      wrong: { email: 'c', phone: '1' },
      fix: { phone: '3' },
      left: ['_id_', 'email_1 unique'],
    },
    {
      name: 'R2: at the validator, because a document does not fit it',
      dbName: 'replaced_index_r2',
      after: usersPsl(' @unique', ' @unique', '  age   Int?\n'),
      wrong: { email: 'c', phone: '3', age: 'ten' },
      fix: { age: 10 },
      left: ['_id_', 'email_1 unique', 'phone_1 unique'],
    },
  ])('finishes a migration that replaced an index and stopped $name', async (journey) => {
    const { dbName, after, wrong, fix, left } = journey;
    const ctx = startProject(dbName);
    await plan(ctx, 'initial', PLAIN);
    expect((await runMigrate(ctx)).exitCode, 'migrate initial').toBe(0);
    const users = client.db(dbName).collection('users');
    await users.insertMany([{ email: 'a', phone: '1' }, { email: 'b', phone: '2' }, { ...wrong }], {
      bypassDocumentValidation: true,
    });
    await plan(ctx, 'unique', after, ['--from', latestMigrationToHash(ctx)]);

    const stopped = await runMigrate(ctx, ['--json']);

    expect(stopped.exitCode).not.toBe(0);
    expect(await indexesOf(dbName, 'users'), engineError(stopped)?.summary).toEqual(left);

    await users.updateOne({ email: 'c' }, { $set: fix }, { bypassDocumentValidation: true });
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, `db migrate: ${finished.stdout}\n${finished.stderr}`).toBe(0);
    expect(await indexesOf(dbName, 'users')).toEqual(['_id_', 'email_1 unique', 'phone_1 unique']);
    expect(await users.countDocuments()).toBe(3);
  });

  it('S1: finishes a migration with every kind of operation, whichever it stopped after', async () => {
    const ctx = startProject('every_kind');
    const initialDir = await plan(ctx, 'initial', EVERY_KIND_BEFORE);
    const contractJson = () =>
      new MongoTargetContractSerializer().deserializeContract(
        JSON.parse(readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8')),
      );
    const before = contractJson();
    const changeDir = await plan(ctx, 'change', EVERY_KIND_AFTER, [
      '--from',
      latestMigrationToHash(ctx),
      ...EVERY_KIND_STATEMENTS,
    ]);
    const migrationTs = join(changeDir, 'migration.ts');
    writeFileSync(
      migrationTs,
      readFileSync(migrationTs, 'utf-8').replace(
        /placeholder\(['"]User\.size:update['"]\)/,
        "[{ $set: { size: { $toInt: '$size' } } }]",
      ),
    );
    const selfEmitted = await selfEmitMigration(ctx, [
      '--dir',
      changeDir,
      '--config',
      ctx.configPath,
    ]);
    expect(selfEmitted.exitCode, `${selfEmitted.stdout}\n${selfEmitted.stderr}`).toBe(0);
    const source = readFileSync(migrationTs, 'utf-8');
    expect(
      Object.keys(PLANNED_KINDS).filter((kind) => !source.includes(`${kind}(`)),
      `kinds that this migration lacks:\n${source}`,
    ).toEqual([]);
    const after = contractJson();
    const opsOf = (dir: string) => JSON.parse(readFileSync(join(dir, 'ops.json'), 'utf-8'));
    const initialOps = opsOf(initialDir);
    const changeOps = opsOf(changeDir);
    const ids = deserializeMongoOps(changeOps).map(({ id }) => id);

    /** Runs the second migration in a new database, stops it after `stopAfter` operations, if given, and then runs it again. */
    async function finish(dbName: string, stopAfter?: number) {
      const db = client.db(dbName);
      await createPrismaCollections(db);
      const run = (
        operations: typeof changeOps,
        from: string | null,
        contract: typeof after,
        stopAt?: number,
      ) => {
        let done = 0;
        return new MongoMigrationRunner(
          new MongoControlAdapterImpl().createRunnerDependencies(
            new MongoControlDriver(db, client),
          ),
        ).execute({
          plan: {
            targetId: 'mongo',
            origin: from === null ? null : { storageHash: from },
            destination: { storageHash: contract.storage.storageHash },
            operations,
          },
          migrationEdges: [
            {
              dirName: 'change',
              migrationHash: contract.storage.storageHash,
              from: from ?? '',
              to: contract.storage.storageHash,
              operationCount: operations.length,
            },
          ],
          destinationContract: contract,
          policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
          frameworkComponents: [],
          strictVerification: false,
          callbacks: {
            onOperationComplete: () => {
              done += 1;
              if (done === stopAt) throw new Error('stopped');
            },
          },
        });
      };
      (await run(initialOps, null, before)).assertOk();
      for (const [collection, documents] of Object.entries(EVERY_KIND_DOCUMENTS)) {
        await db.collection(collection).insertMany(documents.map((document) => ({ ...document })));
      }
      const origin = before.storage.storageHash;
      if (stopAfter !== undefined) {
        await expect(run(changeOps, origin, after, stopAfter)).rejects.toThrow('stopped');
      }
      const result = await run(changeOps, origin, after);
      const collections = (await db.listCollections({}, { nameOnly: true }).toArray())
        .map(({ name }) => name)
        .filter((name) => !name.startsWith('prisma_'))
        .sort();
      return {
        outcome: result.ok ? 'finished' : `${result.failure.code}: ${result.failure.message}`,
        collections: await Promise.all(
          collections.map(async (name) => ({
            name,
            indexes: await indexesOf(dbName, name),
            documents: await db
              .collection(name)
              .find({}, { projection: { _id: 0 }, sort: { _id: 1 } })
              .toArray(),
          })),
        ),
      };
    }

    const uninterrupted = await finish('every_kind_whole');
    expect(uninterrupted.outcome).toBe('finished');
    const resumed: Record<string, unknown> = {};
    for (const [index, id] of ids.entries()) {
      resumed[`${index + 1} ${id}`] = await finish(`every_kind_${index + 1}`, index + 1);
    }

    expect(resumed).toEqual(
      Object.fromEntries(ids.map((id, index) => [`${index + 1} ${id}`, uninterrupted])),
    );
  });
});
