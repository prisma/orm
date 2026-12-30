import { introspectSchema, MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { verifyMongoSchema } from '@internal/family-mongo/schema-verify';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { MongoContract } from '@internal/mongo-contract';
import type { MongoMigrationPlanOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner } from '@internal/target-mongo/control';
import { createIndex, dropIndex } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';

const controlAdapter = new MongoControlAdapterImpl();
const collation = { locale: 'en', strength: 2 };

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = new MongoClient(replSet.getUri());
  await client.connect();
  db = client.db('runner_default_collation');
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  await db.dropDatabase();
  await createPrismaCollections(db);
  await db.createCollection('people', { collation });
});

function contractWith(
  indexes: readonly unknown[],
  options: Record<string, unknown> = { collation },
): MongoContract {
  return {
    storage: {
      storageHash: 'people',
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: { collection: { people: { indexes, options } } },
        },
      },
    },
  } as unknown as MongoContract;
}

/** `createIndex('people', [email])`, whole, as the published 8.0.1 wrote it in `ops.json`. */
const storedBy801 = [
  {
    id: 'index.people.create(email_1)',
    label: 'Create index email_1 on people (email:1)',
    operationClass: 'additive',
    precheck: [
      {
        description: 'no index named email_1 exists on people',
        source: {
          kind: 'listIndexes',
          collection: 'people',
        },
        filter: {
          kind: 'field',
          field: 'name',
          op: '$eq',
          value: 'email_1',
        },
        expect: 'notExists',
        object: 'an index named "email_1" in "people"',
      },
      {
        description: 'no index with the same keys and options exists on people',
        source: {
          kind: 'listIndexes',
          collection: 'people',
        },
        filter: {
          kind: 'and',
          exprs: [
            {
              kind: 'field',
              field: 'key',
              op: '$eq',
              value: {
                email: 1,
              },
            },
            {
              kind: 'not',
              expr: {
                kind: 'field',
                field: 'unique',
                op: '$eq',
                value: true,
              },
            },
            {
              kind: 'not',
              expr: {
                kind: 'field',
                field: 'sparse',
                op: '$eq',
                value: true,
              },
            },
            {
              kind: 'exists',
              field: 'expireAfterSeconds',
              exists: false,
            },
            {
              kind: 'exists',
              field: 'partialFilterExpression',
              exists: false,
            },
            {
              kind: 'exists',
              field: 'wildcardProjection',
              exists: false,
            },
            {
              kind: 'exists',
              field: 'collation',
              exists: false,
            },
          ],
        },
        expect: 'notExists',
        object: 'an index on { email: 1 } in "people"',
      },
    ],
    execute: [
      {
        description: 'create index email_1 on people',
        command: {
          kind: 'createIndex',
          collection: 'people',
          keys: [
            {
              direction: 1,
              field: 'email',
            },
          ],
          name: 'email_1',
        },
      },
    ],
    postcheck: [
      {
        description: 'index email_1 exists on people',
        source: {
          kind: 'listIndexes',
          collection: 'people',
        },
        filter: {
          kind: 'and',
          exprs: [
            {
              kind: 'field',
              field: 'name',
              op: '$eq',
              value: 'email_1',
            },
            {
              kind: 'and',
              exprs: [
                {
                  kind: 'field',
                  field: 'key',
                  op: '$eq',
                  value: {
                    email: 1,
                  },
                },
                {
                  kind: 'not',
                  expr: {
                    kind: 'field',
                    field: 'unique',
                    op: '$eq',
                    value: true,
                  },
                },
                {
                  kind: 'not',
                  expr: {
                    kind: 'field',
                    field: 'sparse',
                    op: '$eq',
                    value: true,
                  },
                },
                {
                  kind: 'exists',
                  field: 'expireAfterSeconds',
                  exists: false,
                },
                {
                  kind: 'exists',
                  field: 'partialFilterExpression',
                  exists: false,
                },
                {
                  kind: 'exists',
                  field: 'wildcardProjection',
                  exists: false,
                },
                {
                  kind: 'exists',
                  field: 'collation',
                  exists: false,
                },
              ],
            },
          ],
        },
        expect: 'exists',
      },
    ],
  },
];

function execute(
  operations: readonly unknown[],
  contract: MongoContract,
  strictVerification = true,
) {
  return new MongoMigrationRunner(
    controlAdapter.createRunnerDependencies(new MongoControlDriver(db, client)),
  ).execute({
    plan: {
      targetId: 'mongo',
      operations: JSON.parse(JSON.stringify(operations)) as MongoMigrationPlanOperation[],
      origin: null,
      destination: { storageHash: contract.storage.storageHash },
    },
    migrationEdges: [
      buildFabricatedMigrationEdge({
        currentSignatureStorageHash: undefined,
        destinationStorageHash: contract.storage.storageHash,
        operationCount: operations.length,
      }),
    ],
    destinationContract: contract,
    strictVerification,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    frameworkComponents: [],
  });
}

async function run(...args: Parameters<typeof execute>) {
  const result = await execute(...args);
  return result.ok
    ? { ok: true, executed: result.value.operationsExecuted }
    : {
        ok: false,
        code: result.failure.code,
        message: result.failure.message,
        index: result.failure.meta['index'],
      };
}

const email = [{ field: 'email', direction: 1 as const }];
const inherited = { name: 'email_1', keys: email };

describe('indexes of a collection with a default collation', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  it('applies a createIndex 8.0.1 wrote', async () => {
    expect(await run(storedBy801, contractWith([inherited]))).toEqual({ ok: true, executed: 1 });
  });

  it('finishes that migration on a database where 8.0.1 built the index and stopped', async () => {
    await db.collection('people').createIndex({ email: 1 }, { name: 'email_1' });

    expect(await run(storedBy801, contractWith([inherited]))).toEqual({ ok: true, executed: 0 });
  });

  it('does not take an index with another collation for the one it creates', async () => {
    await db
      .collection('people')
      .createIndex({ email: 1 }, { name: 'email_1', collation: { locale: 'simple' } });

    expect(await run(storedBy801, contractWith([inherited]))).toMatchObject({
      ok: false,
      code: 'MIGRATION.PRECHECK_FAILED',
    });
  });

  it('creates an index that gives another field with the simple collation', async () => {
    const options = { name: 'email_1', collation: { locale: 'simple', strength: 1 } } as const;

    expect(
      await run(
        [createIndex('people', email, options)],
        contractWith([{ ...options, keys: email }]),
      ),
    ).toEqual({ ok: true, executed: 1 });
  });

  it('reads the default collation of a time-series collection', async () => {
    // Strict verification reports the index MongoDB creates by itself on the metaField and timeField.
    const strictVerification = false;
    const timeseries = { timeField: 'at', metaField: 'email' };
    await db.dropCollection('people');
    await db.createCollection('people', { collation, timeseries });
    const reported = await db.listCollections({ name: 'people' }).toArray();

    expect(reported).toMatchObject([{ type: 'timeseries', options: { collation } }]);
    expect(
      await run(
        storedBy801,
        contractWith([inherited], { collation, timeseries }),
        strictVerification,
      ),
    ).toEqual({
      ok: true,
      executed: 1,
    });
    expect(await db.collection('people').listIndexes().toArray()).toContainEqual(
      expect.objectContaining({ name: 'email_1', collation: expect.objectContaining(collation) }),
    );
  });

  it('creates an inheriting index beside a simple one on the same keys, which 8.0.1 refused', async () => {
    const other = { name: 'other', collation: { locale: 'simple' } };
    await db.collection('people').createIndex({ email: 1 }, other);

    expect(await run(storedBy801, contractWith([inherited, { ...other, keys: email }]))).toEqual({
      ok: true,
      executed: 1,
    });
  });

  it('refuses to create it beside an inheriting one of another name', async () => {
    await db.collection('people').createIndex({ email: 1 }, { name: 'other' });

    expect(await run(storedBy801, contractWith([inherited]))).toMatchObject({
      ok: false,
      code: 'MIGRATION.PRECHECK_FAILED',
    });
  });

  it.each([
    { creates: 'none', options: { name: 'new' }, found: 'inherits' },
    {
      creates: 'the simple one',
      options: { name: 'new', collation: { locale: 'simple' } },
      found: 'simple',
    },
  ])(
    'names the one of two indexes on the same keys that a createIndex with the collation $creates repeats',
    async ({ options, found }) => {
      const people = db.collection('people');
      await people.createIndex({ email: 1 }, { name: 'simple', collation: { locale: 'simple' } });
      await people.createIndex({ email: 1 }, { name: 'inherits' });

      expect(
        await run(
          [createIndex('people', email, options)],
          contractWith([{ ...options, keys: email }]),
        ),
      ).toEqual({
        ok: false,
        code: 'MIGRATION.PRECHECK_FAILED',
        message: `Op index.people.create(new) stopped: collection people already has this index, under the name ${found}`,
        index: found,
      });
      await expect(people.createIndex({ email: 1 }, options)).rejects.toThrow(
        `Index already exists with a different name: ${found}`,
      );
    },
  );

  it.each([
    ['a date', new Date('2020-01-01T00:00:00Z')],
    ['an ObjectId', new ObjectId('64b000000000000000000001')],
  ])('names the index that has the same partial filter with %s', async (_, value) => {
    const filter = { partialFilterExpression: { at: { $gt: value } } };
    await db.collection('people').createIndex({ email: 1 }, { name: 'found', ...filter });

    expect(
      await run([createIndex('people', email, { name: 'new', ...filter })], contractWith([])),
    ).toEqual({
      ok: false,
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Op index.people.create(new) stopped: collection people already has this index, under the name found',
      index: 'found',
    });
  });

  it('offers no drop of an index with a date in its partial filter that the contract has too', async () => {
    const filter = { partialFilterExpression: { at: { $gt: new Date('2020-01-01T00:00:00Z') } } };
    const found = { name: 'any_case', ...filter };
    await db.collection('people').createIndex({ email: 1 }, found);

    const failure = (
      await execute(
        [createIndex('people', email, { name: 'exact', collation: { locale: 'en' }, ...filter })],
        contractWith([{ ...found, collation, keys: email }]),
      )
    ).assertNotOk();

    expect(failure.why).toContain('The contract has any_case too, and nothing would create it');
    expect(failure.fix).not.toContain('drop any_case');
  });

  it('can hold an index beside one that differs in a collation field the call leaves out, once the field is written', async () => {
    const people = db.collection('people');
    const anyCase = { name: 'any_case', keys: email };
    const exact = (written: { locale: string; strength?: number }) => ({
      name: 'exact',
      collation: written,
    });
    const createExact = (written: { locale: string; strength?: number }) =>
      run(
        [createIndex('people', email, exact(written))],
        contractWith([anyCase, { ...exact(written), keys: email }]),
      );
    const names = async () => (await people.listIndexes().toArray()).map(({ name }) => name);
    await people.createIndex({ email: 1 }, { name: 'any_case' });

    const refused = await createExact({ locale: 'en' });
    await people.createIndex({ email: 1 }, exact({ locale: 'en' }));
    const heldByMongoDB = await names();
    await people.dropIndex('exact');
    const applied = await createExact({ locale: 'en', strength: 3 });

    expect({ refused, heldByMongoDB, applied, held: await names() }).toEqual({
      refused: {
        ok: false,
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Op index.people.create(exact) stopped: index any_case of collection people has the same keys, and a collation that index exact does not say it differs from',
        index: 'any_case',
      },
      heldByMongoDB: ['_id_', 'any_case', 'exact'],
      applied: { ok: true, executed: 1 },
      held: ['_id_', 'any_case', 'exact'],
    });
  });

  it.each([
    ['inherits it', undefined],
    ['is simple', { locale: 'simple' }],
    ['has another collation', { locale: 'fr' }],
  ])('drops an index that %s', async (_, indexCollation) => {
    const options = {
      name: 'email_1',
      ...(indexCollation === undefined ? {} : { collation: indexCollation }),
    };
    await db.collection('people').createIndex({ email: 1 }, options);

    expect(await run([dropIndex('people', email, options)], contractWith([]))).toEqual({
      ok: true,
      executed: 1,
    });
  });

  it.each([
    ['ascending', { place: 1 }, 1],
    ['hashed', { place: 'hashed' }, 'hashed'],
    ['2dsphere', { place: '2dsphere' }, '2dsphere'],
    ['wildcard', { 'place.$**': 1 }, 1],
  ] as const)('verifies an inheriting %s index', async (_, keySpec, direction) => {
    const name = await db.collection('people').createIndex(keySpec);
    const [field] = Object.keys(keySpec);

    const { ok, schema } = verifyMongoSchema({
      contract: contractWith([{ name, keys: [{ field, direction }] }]),
      schema: await introspectSchema(db),
      strict: true,
      frameworkComponents: [],
    });

    expect({ ok, issues: schema.issues }).toEqual({ ok: true, issues: [] });
  });

  it.each([
    ['text', { bio: 'text' }],
    ['2d', { place: '2d' }],
  ] as const)('cannot hold a %s index that is not simple', async (_, keySpec) => {
    const people = db.collection('people');

    await expect(people.createIndex(keySpec)).rejects.toThrow(/does not support collation/);
    await expect(
      db.collection('plain').createIndex(keySpec, { collation: { locale: 'fr' } }),
    ).rejects.toThrow(/does not support collation/);
    await expect(people.createIndex(keySpec, { collation: { locale: 'simple' } })).resolves.toEqual(
      expect.any(String),
    );
  });
});
