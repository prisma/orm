import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { MongoCollection, type MongoIndexInput } from '@internal/mongo-contract';
import type {
  AnyMongoMigrationOperation,
  MongoMigrationCheck,
  MongoMigrationPlanOperation,
} from '@internal/mongo-query-ast/control';
import {
  deserializeMongoOps,
  MongoMigrationRunner,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import {
  createIndex,
  dataTransform,
  dropIndex,
  rawUpdateMany,
} from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';
import writtenBy801 from './replaced-indexes.8.0.1.ops.json' with { type: 'json' };
import { contract } from './runner-statements-fixtures';

const DB_NAME = 'replaced_index';
const START = 'start';
const email = [{ field: 'email', direction: 1 as const }];
const phone = [{ field: 'phone', direction: 1 as const }];

const dropEmail = dropIndex('users', email, {});
const createEmail = createIndex('users', email, { unique: true });
/** Has no check, so every run of it counts. */
const count = dataTransform('count', {
  run: () => rawUpdateMany('counters', {}, { $inc: { runs: 1 } }),
});
const uniqueEmail: MongoIndexInput = { name: 'email_1', keys: email, unique: true };
const uniquePhone: MongoIndexInput = { name: 'phone_1', keys: phone, unique: true };

/** The migration of two `@@index` to `@unique`, in the order of `migration plan`. */
const replaceBoth = [
  dropEmail,
  dropIndex('users', phone, {}),
  createEmail,
  createIndex('users', phone, { unique: true }),
];

describe('a migration that replaces an index under its name', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const adapter = new MongoControlAdapterImpl();
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: {
        count: 1,
        storageEngine: 'wiredTiger',
        args: ['--setParameter', 'enableTestCommands=1'],
      },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db(DB_NAME);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    for (const { name } of await db.listCollections().toArray()) await db.dropCollection(name);
    await createPrismaCollections(db);
    await db.collection('counters').insertOne({ runs: 0 });
    await users().insertMany([
      { email: 'a', phone: '1' },
      { email: 'b', phone: '2' },
    ]);
    await adapter.initSignature(new MongoControlDriver(db, client), 'app', {
      storageHash: START,
      profileHash: 'p1',
    });
  });

  afterEach(() => holdBuilds('off'));

  const users = () => db.collection('users');

  const holdBuilds = (mode: 'alwaysOn' | 'off') =>
    client.db('admin').command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode });

  async function until(condition: () => Promise<boolean>) {
    while (!(await condition())) await new Promise((resolve) => setTimeout(resolve, 20));
  }

  /** Runs each list of operations as one migration. Resolves to the outcome, the operations whose commands ran, and what the database holds. */
  async function run(
    migrations: readonly (readonly AnyMongoMigrationOperation[])[],
    indexes: readonly MongoIndexInput[],
  ) {
    const driver = new MongoControlDriver(db, client);
    const result = await new MongoMigrationRunner(adapter.createRunnerDependencies(driver)).execute(
      {
        plan: {
          targetId: 'mongo',
          origin: { storageHash: START },
          destination: { storageHash: 'end' },
          operations: JSON.parse(serializeMongoOps(migrations.flat())),
        },
        migrationEdges: migrations.map((operations, index) => ({
          dirName: `00${index + 1}`,
          migrationHash: `h${index + 1}`,
          from: index === 0 ? START : `c${index}`,
          to: index === migrations.length - 1 ? 'end' : `c${index + 1}`,
          operationCount: operations.length,
        })),
        destinationContract: contract('end', {}, { users: new MongoCollection({ indexes }) }),
        policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
        frameworkComponents: [],
        strictVerification: false,
      },
    );
    return {
      outcome: result.ok ? result.value.operationsExecuted : result.failure.code,
      stoppedAt: result.ok ? undefined : result.failure.meta.failedCheck?.operationId,
      indexes: (await users().listIndexes().toArray())
        .filter(({ name }) => name !== '_id_')
        .map(({ name, unique, sparse }) =>
          [name, unique && 'unique', sparse && 'sparse'].filter(Boolean).join(' '),
        )
        .sort(),
      runs: (await db.collection('counters').findOne())?.['runs'],
      signature: (await adapter.readSignature(driver, 'app'))?.storageHash,
    };
  }

  it.each([
    ['today', replaceBoth],
    ['by 8.0.1', deserializeMongoOps(writtenBy801)],
  ])(
    'finishes on the second run when a later index stopped the first, as written %s',
    async (_name, replaces) => {
      await users().createIndex({ email: 1 });
      await users().createIndex({ phone: 1 });
      await users().insertOne({ email: 'c', phone: '1' });

      expect(await run([replaces], [uniqueEmail, uniquePhone])).toMatchObject({
        outcome: 'MIGRATION.EXECUTION_FAILED',
        indexes: ['email_1 unique'],
        signature: START,
      });

      await users().updateOne({ email: 'c' }, { $set: { phone: '3' } });

      expect(await run([replaces], [uniqueEmail, uniquePhone])).toEqual({
        outcome: 1,
        stoppedAt: undefined,
        indexes: ['email_1 unique', 'phone_1 unique'],
        runs: 0,
        signature: 'end',
      });
    },
  );

  it('drops the old index on a first run', async () => {
    await users().createIndex({ email: 1 });

    expect(await run([[dropEmail, createEmail]], [uniqueEmail])).toMatchObject({
      outcome: 2,
      indexes: ['email_1 unique'],
    });
  });

  /** The after-check of `createEmail` as a release wrote it that compared no option. */
  const comparesNoOption: MongoMigrationPlanOperation = {
    ...createEmail,
    postcheck: dropIndex('users', email).precheck,
  };

  it('drops the old index on a first run when the after-check of the create holds for it, too', async () => {
    await users().createIndex({ email: 1 });

    expect(await run([[dropEmail, comparesNoOption]], [uniqueEmail])).toMatchObject({
      outcome: 2,
      indexes: ['email_1 unique'],
    });
  });

  it("stops at the author's check on a first run, when the after-check of the create holds for the old index", async () => {
    await users().createIndex({ email: 1 });
    const [own] = dropEmail.precheck;
    const [named] = dropIndex('users', phone).precheck;
    if (own === undefined || named === undefined) throw new Error('dropIndex has no precheck');
    const author: MongoMigrationCheck = { ...named, description: 'users have an index on phone' };

    for (const precheck of [
      [own, author],
      [author, own],
    ]) {
      expect(
        await run([[{ ...dropEmail, precheck }, comparesNoOption]], [uniqueEmail]),
      ).toMatchObject({
        outcome: 'MIGRATION.PRECHECK_FAILED',
        stoppedAt: dropEmail.id,
        indexes: ['email_1'],
        signature: START,
      });
    }
  });

  it('takes an index that somebody made by hand as the new one', async () => {
    await users().createIndex({ email: 1 }, { unique: true });

    expect(await run([[dropEmail, createEmail]], [uniqueEmail])).toMatchObject({
      outcome: 0,
      indexes: ['email_1 unique'],
      signature: 'end',
    });
  });

  it('stops at the drop, before it changes a document, when the index is neither of the two', async () => {
    await users().createIndex({ email: 1 }, { sparse: true });

    expect(await run([[dropEmail, count, createEmail]], [uniqueEmail])).toMatchObject({
      outcome: 'MIGRATION.PRECHECK_FAILED',
      stoppedAt: dropEmail.id,
      indexes: ['email_1 sparse'],
      runs: 0,
      signature: START,
    });
  });

  it.each([
    {
      ends: 'finishes',
      emails: ['c', 'd'],
      first: { outcome: 0, indexes: ['email_1 unique'], signature: 'end' },
    },
    {
      ends: 'removes',
      emails: ['c', 'c'],
      first: { outcome: 'MIGRATION.EXECUTION_FAILED', indexes: [], signature: START },
    },
  ])(
    'skips the drop while MongoDB is still creating the new index, and waits until it $ends it',
    async ({ emails, first }) => {
      await users().insertMany(emails.map((value) => ({ email: value })));
      await holdBuilds('alwaysOn');
      const ended = users()
        .createIndex({ email: 1 }, { unique: true })
        .catch(() => '');
      await until(async () =>
        (await users().listIndexes().toArray()).some(({ name }) => name === 'email_1'),
      );
      const running = run([[dropEmail, createEmail]], [uniqueEmail]);
      await until(async () => {
        const waiting = await client
          .db('admin')
          .aggregate([
            { $currentOp: { allUsers: true } },
            { $match: { 'command.createIndexes': 'users', desc: /^conn/ } },
          ])
          .toArray();
        return waiting.length === 2;
      });
      await holdBuilds('off');
      await ended;

      expect(await running).toMatchObject(first);
      if (first.signature === 'end') return;

      await users().deleteOne({ email: 'c' });

      expect(await run([[dropEmail, createEmail]], [uniqueEmail])).toMatchObject({
        outcome: 1,
        indexes: ['email_1 unique'],
        signature: 'end',
      });
    },
  );

  it('stops at the comparison of the schema when a weak after-check passes a wrong index as the new one', async () => {
    await users().createIndex({ email: 1 }, { sparse: true });

    expect(await run([[dropEmail, comparesNoOption]], [uniqueEmail])).toMatchObject({
      outcome: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      indexes: ['email_1 sparse'],
      signature: START,
    });
  });

  it('stops at the drop when only a later migration creates the name again', async () => {
    await users().createIndex({ email: 1 }, { unique: true });

    expect(await run([[dropEmail], [createEmail]], [uniqueEmail])).toMatchObject({
      outcome: 'MIGRATION.PRECHECK_FAILED',
      stoppedAt: dropEmail.id,
      indexes: ['email_1 unique'],
      signature: START,
    });
  });
});
