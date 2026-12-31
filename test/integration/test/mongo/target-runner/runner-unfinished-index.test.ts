import { introspectSchema, MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { verifyMongoSchema } from '@internal/family-mongo/schema-verify';
import { type MigrationPlan, planOriginOf } from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { MongoContract, MongoIndexInput } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  MongoMigrationPlanner,
  MongoMigrationRunner,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import {
  createIndex,
  dropCollection,
  dropIndex,
  renameCollection,
} from '@internal/target-mongo/migration';
import { ifDefined } from '@internal/utils/defined';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';

const controlAdapter = new MongoControlAdapterImpl();
const POLICY = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
} as const;
const HOLD_BUILDS = 'hangAfterStartingIndexBuild';
const TEST_COMMANDS = ['--setParameter', 'enableTestCommands=1'];

const slug = [{ field: 'slug', direction: 1 as const }];
const newIndex = { name: 'slug_unique', unique: true };
const newContractIndex: MongoIndexInput = { ...newIndex, keys: slug };

function contractWith(
  indexes: readonly MongoIndexInput[],
  otherCollections: Readonly<Record<string, unknown>> = {},
  options?: Readonly<Record<string, unknown>>,
): MongoContract {
  return {
    storage: {
      storageHash: 'dest',
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: {
            collection: {
              posts: { indexes, ...ifDefined('options', options) },
              ...otherCollections,
            },
          },
        },
      },
    },
  } as unknown as MongoContract;
}

interface Server {
  readonly uri: string;
  stop(): Promise<unknown>;
}

async function startReplicaSet(): Promise<Server> {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger', args: TEST_COMMANDS },
  });
  return { uri: replSet.getUri(), stop: () => replSet.stop() };
}

async function startStandalone(): Promise<Server> {
  const server = await MongoMemoryServer.create({
    instance: { storageEngine: 'wiredTiger', args: TEST_COMMANDS },
  });
  return { uri: server.getUri(), stop: () => server.stop() };
}

describe.each([
  { topology: 'a replica set', start: startReplicaSet },
  { topology: 'a standalone server', start: startStandalone },
])(
  'an index MongoDB is still building, on $topology',
  {
    timeout: timeouts.spinUpMongoMemoryServer,
  },
  ({ start }) => {
    let server: Server;
    let client: MongoClient;
    let db: Db;

    beforeAll(async () => {
      server = await start();
      client = new MongoClient(server.uri);
      await client.connect();
      db = client.db('runner_unfinished_index');
    }, timeouts.spinUpMongoMemoryServer);

    afterAll(async () => {
      await client?.close();
      await server?.stop();
    }, timeouts.spinUpMongoMemoryServer);

    beforeEach(async () => {
      for (const { name } of await db.listCollections().toArray()) await db.dropCollection(name);
      await createPrismaCollections(db);
    });

    afterEach(() => holdBuilds('off'));

    async function holdBuilds(mode: 'alwaysOn' | 'off') {
      await client.db('admin').command({ configureFailPoint: HOLD_BUILDS, mode });
    }

    async function indexNames(): Promise<string[]> {
      const indexes = await db.collection('posts').listIndexes().toArray();
      return indexes.map((index) => String(index['name'])).sort();
    }

    /** The `createIndexes` commands clients have sent and not been answered. */
    async function waitingClients(): Promise<number> {
      const operations = await client
        .db('admin')
        .aggregate([
          { $currentOp: { allUsers: true } },
          { $match: { 'command.createIndexes': 'posts', desc: /^conn/ } },
        ])
        .toArray();
      return operations.length;
    }

    async function until(condition: () => Promise<boolean>) {
      while (!(await condition())) await new Promise((resolve) => setTimeout(resolve, 20));
    }

    /** Starts the build an interrupted run leaves behind, and holds it open; resolves to how it ended. */
    async function leaveBuildRunning(slugs: readonly string[]) {
      const posts = db.collection('posts');
      await posts.insertMany(slugs.map((value) => ({ slug: value })));
      await posts.createIndex({ slug: 1 });
      await holdBuilds('alwaysOn');
      const ended = posts.createIndex({ slug: 1 }, newIndex).then(
        () => 'built',
        () => 'failed',
      );
      await until(async () => (await indexNames()).includes(newIndex.name));
      return { ended };
    }

    function run(
      operations: readonly AnyMongoMigrationOperation[],
      contract: MongoContract,
      onSchemaRead: () => void = () => {},
    ) {
      const plan: MigrationPlan = {
        targetId: 'mongo',
        operations: JSON.parse(serializeMongoOps(operations)),
        origin: null,
        destination: { storageHash: 'dest' },
      };
      const dependencies = controlAdapter.createRunnerDependencies(
        new MongoControlDriver(db, client),
      );
      return new MongoMigrationRunner({
        ...dependencies,
        introspectSchema: () => {
          onSchemaRead();
          return dependencies.introspectSchema();
        },
      }).execute({
        plan,
        migrationEdges: [
          buildFabricatedMigrationEdge({
            currentSignatureStorageHash: undefined,
            destinationStorageHash: 'dest',
            operationCount: operations.length,
          }),
        ],
        destinationContract: contract,
        policy: POLICY,
        frameworkComponents: [],
        strictVerification: false,
      });
    }

    /** Runs the operations while the build is held, lets the build go on once the run waits for it or has ended, and says which it was. */
    async function runDuringBuild(
      operations: readonly AnyMongoMigrationOperation[],
      contract: MongoContract,
    ) {
      let ended = false;
      const running = run(operations, contract).finally(() => {
        ended = true;
      });
      await until(async () => ended || (await waitingClients()) === 2);
      const waited = !ended;
      await holdBuilds('off');
      return { waited, result: await running };
    }

    async function signed(): Promise<boolean> {
      return (await db.collection('prisma_signatures').countDocuments()) > 0;
    }

    it('is waited for by a run that creates it, which then counts it as created before and signs', async () => {
      const { ended } = await leaveBuildRunning(['a', 'b']);

      const { waited, result } = await runDuringBuild(
        [createIndex('posts', slug, newIndex)],
        contractWith([newContractIndex]),
      );

      expect({
        waited,
        executed: result.assertOk().operationsExecuted,
        firstBuild: await ended,
        indexes: await indexNames(),
        signed: await signed(),
      }).toEqual({
        waited: true,
        executed: 0,
        firstBuild: 'built',
        indexes: ['_id_', 'slug_1', 'slug_unique'],
        signed: true,
      });
    });

    it('stops the run before the drop of the index it replaces, unsigned, when the build fails', async () => {
      const { ended } = await leaveBuildRunning(['a', 'a']);

      const { waited, result } = await runDuringBuild(
        [createIndex('posts', slug, newIndex), dropIndex('posts', slug, {})],
        contractWith([newContractIndex]),
      );

      const failure = result.assertNotOk();
      expect({
        waited,
        code: failure.code,
        message: failure.message,
        databaseUnchanged: failure.meta.databaseUnchanged,
        firstBuild: await ended,
        indexes: await indexNames(),
        signed: await signed(),
      }).toEqual({
        waited: true,
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          'Operation index.posts.create(slug_unique) failed: the unique index slug_unique cannot be built, because two documents in collection posts hold the same value { slug: "a" }',
        databaseUnchanged: true,
        firstBuild: 'failed',
        indexes: ['_id_', 'slug_1'],
        signed: false,
      });
    });

    it('drops the old index once the build has succeeded', async () => {
      await leaveBuildRunning(['a', 'b']);

      const { waited, result } = await runDuringBuild(
        [createIndex('posts', slug, newIndex), dropIndex('posts', slug, {})],
        contractWith([newContractIndex]),
      );

      expect({ waited, ok: result.ok, indexes: await indexNames() }).toEqual({
        waited: true,
        ok: true,
        indexes: ['_id_', 'slug_unique'],
      });
    });

    it('is waited for at the end of a run that does not create it, so that the run signs and nothing runs again', async () => {
      const { ended } = await leaveBuildRunning(['a', 'b']);
      await db.collection('notes').insertOne({ text: 'old' });
      await db.collection('memos').insertOne({ text: 'kept' });
      let runEnded = false;
      let schemaReads = 0;

      const running = run(
        [dropCollection('notes'), renameCollection('memos', 'notes')],
        contractWith([{ name: 'slug_1', keys: slug }, newContractIndex], { notes: {} }),
        () => {
          schemaReads += 1;
        },
      ).finally(() => {
        runEnded = true;
      });
      await until(async () => runEnded || schemaReads === 2);
      const waited = !runEnded;
      const signedBefore = await signed();
      await holdBuilds('off');
      const result = await running;

      expect({
        waited,
        signedBefore,
        ok: result.ok,
        signed: await signed(),
        firstBuild: await ended,
        notes: (await db.collection('notes').find().toArray()).map(({ text }) => text),
      }).toEqual({
        waited: true,
        signedBefore: false,
        ok: true,
        signed: true,
        firstBuild: 'built',
        notes: ['kept'],
      });
    });

    it('is not waited for when MongoDB holds it as hidden, and the next run signs once it is finished', async () => {
      const posts = db.collection('posts');
      await posts.insertMany([{ slug: 'a' }, { slug: 'b' }]);
      await holdBuilds('alwaysOn');
      const built = posts.createIndex({ slug: 1 }, { ...newIndex, hidden: true });
      await until(async () => (await indexNames()).includes(newIndex.name));
      const runIt = () =>
        run([createIndex('posts', slug, newIndex)], contractWith([newContractIndex]));

      const refused = await runIt();
      const signedBefore = await signed();
      await holdBuilds('off');
      await built;
      const next = await runIt();

      expect({
        refused: refused.assertNotOk().why,
        signedBefore,
        next: next.assertOk().operationsExecuted,
        signed: await signed(),
      }).toEqual({
        refused: expect.stringContaining(
          'because the index has other options than Prisma gives it, such as hidden.',
        ),
        signedBefore: false,
        next: 0,
        signed: true,
      });
    });

    it('is marked in the introspected schema', async () => {
      await leaveBuildRunning(['a', 'b']);

      const schema = await introspectSchema(db);

      expect(
        schema.collection('posts')?.indexes.map(({ name, building }) => ({ name, building })),
      ).toEqual([
        { name: 'slug_1', building: undefined },
        { name: 'slug_unique', building: true },
      ]);
    });

    it('is marked on a time-series collection, and planned as a drop when the contract lacks it', async () => {
      const timeseries = { timeField: 'at', metaField: 'meta' };
      const metrics = await db.createCollection('metrics', { timeseries });
      await metrics.insertOne({ at: new Date(), meta: { host: 'a' } });
      await holdBuilds('alwaysOn');
      const ended = metrics.createIndex({ 'meta.host': 1 }, { name: 'by_host' }).catch(() => {});
      await until(async () =>
        (await metrics.listIndexes().toArray()).some(({ name }) => name === 'by_host'),
      );

      const schema = await introspectSchema(db);
      const operations = planned(
        contractWith([], { metrics: { options: { timeseries } } }),
        schema,
      );
      await holdBuilds('off');
      await ended;
      await metrics.drop();

      expect({
        building: schema
          .collection('metrics')
          ?.indexes.filter(({ building }) => building)
          .map(({ name }) => name),
        plansDrop: operations.some(({ id }) => id === 'index.metrics.drop(by_host)'),
      }).toEqual({ building: ['by_host'], plansDrop: true });
    });

    it('fails a schema check, and is planned as a create that waits for the build', async () => {
      await leaveBuildRunning(['a', 'b']);
      const contract = contractWith([{ name: 'slug_1', keys: slug }, newContractIndex]);
      const schema = await introspectSchema(db);
      const verify = verifyMongoSchema({
        contract,
        schema,
        strict: true,
        frameworkComponents: [],
      });
      const operations = planned(contract, schema);

      const { waited, result } = await runDuringBuild(operations, contract);

      expect({
        issues: verify.schema.issues.map(({ path, explanation }) => ({ path, explanation })),
        operations: operations.map(({ id }) => id),
        waited,
        ok: result.ok,
      }).toEqual({
        issues: [
          {
            path: ['posts', 'index:slug_unique'],
            explanation: {
              text: 'MongoDB is still creating this index, and removes it again if a document violates it, for example by repeating a value of a unique index. Prisma treats it as missing until MongoDB has finished it.',
              cause: 'in-progress',
            },
          },
        ],
        operations: ['index.posts.create(slug_unique)'],
        waited: true,
        ok: true,
      });
    });

    it('is reported, planned and waited for in a collection with a default collation', async () => {
      const collation = { locale: 'en', strength: 2 };
      await db.createCollection('posts', { collation });
      const { ended } = await leaveBuildRunning(['a', 'b']);
      const contract = contractWith(
        [{ name: 'slug_1', keys: slug }, newContractIndex],
        {},
        { collation },
      );
      const schema = await introspectSchema(db);
      const verify = verifyMongoSchema({
        contract,
        schema,
        strict: true,
        frameworkComponents: [],
      });
      const operations = planned(contract, schema);

      const { waited, result } = await runDuringBuild(operations, contract);

      expect({
        reported: verify.schema.issues.map(({ path }) => path),
        operations: operations.map(({ id }) => id),
        waited,
        executed: result.assertOk().operationsExecuted,
        firstBuild: await ended,
        signed: await signed(),
      }).toEqual({
        reported: [['posts', 'index:slug_unique']],
        operations: ['index.posts.create(slug_unique)'],
        waited: true,
        executed: 0,
        firstBuild: 'built',
        signed: true,
      });
    });

    it('is not signed when that build fails on values the collation takes as equal', async () => {
      await db.createCollection('posts', { collation: { locale: 'en', strength: 2 } });
      const { ended } = await leaveBuildRunning(['a', 'A']);

      const { waited, result } = await runDuringBuild(
        [createIndex('posts', slug, newIndex)],
        contractWith([newContractIndex]),
      );

      expect({
        waited,
        code: result.assertNotOk().code,
        firstBuild: await ended,
        indexes: await indexNames(),
        signed: await signed(),
      }).toEqual({
        waited: true,
        code: 'MIGRATION.EXECUTION_FAILED',
        firstBuild: 'failed',
        indexes: ['_id_', 'slug_1'],
        signed: false,
      });
    });

    it('is planned as a drop, which ends the build, when the contract does not have it', async () => {
      const { ended } = await leaveBuildRunning(['a', 'b']);
      const contract = contractWith([{ name: 'slug_1', keys: slug }]);
      const operations = planned(contract, await introspectSchema(db));

      const result = await run(operations, contract);
      await holdBuilds('off');

      expect({
        operations: operations.map(({ id }) => id),
        ok: result.ok,
        build: await ended,
        indexes: await indexNames(),
      }).toEqual({
        operations: ['index.posts.drop(slug_unique)'],
        ok: true,
        build: 'failed',
        indexes: ['_id_', 'slug_1'],
      });
    });
  },
);

function planned(
  contract: MongoContract,
  schema: Awaited<ReturnType<typeof introspectSchema>>,
): readonly AnyMongoMigrationOperation[] {
  const result = new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract,
    schema,
    policy: POLICY,
    fromContract: null,
    origin: planOriginOf(null),
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error('Planner failed unexpectedly');
  return result.plan.operations as readonly AnyMongoMigrationOperation[];
}
