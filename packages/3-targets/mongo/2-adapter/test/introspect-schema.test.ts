import { indexLookupKey } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaIR,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { BSONRegExp, type Db, MongoClient, MongoServerError } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertIndexStateReadable,
  introspectSchema,
  isDefaultIdIndex,
} from '../src/core/introspect-schema';

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;
const dbName = 'introspect_schema_test';

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = new MongoClient(replSet.getUri());
  await client.connect();
  db = client.db(dbName);
});

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
});

beforeEach(async () => {
  const collections = await db.listCollections().toArray();
  for (const col of collections) {
    const name = col['name'] as string;
    if (name.startsWith('system.')) continue;
    await db.dropCollection(name);
  }
});

describe('introspectSchema', () => {
  it('may read which indexes are being built', async () => {
    await db.createCollection('prisma_signatures');

    await expect(assertIndexStateReadable(db)).resolves.toBeUndefined();
  });

  it('returns empty IR for empty database', async () => {
    const ir = await introspectSchema(db);

    expect(ir).toBeInstanceOf(MongoSchemaIR);
    expect(ir.collections).toEqual([]);
  });

  it('introspects a collection with no user indexes', async () => {
    await db.createCollection('users');

    const ir = await introspectSchema(db);

    expect(ir.collectionNames).toEqual(['users']);
    const users = ir.collection('users')!;
    expect(users).toBeInstanceOf(MongoSchemaCollection);
    expect(users.name).toBe('users');
    expect(users.indexes).toEqual([]);
  });

  it('reads each index under the name MongoDB holds it by, two indexes on the same keys apart', async () => {
    await db
      .collection('users')
      .createIndex({ email: 1 }, { unique: true, name: 'User_email_key' });
    await db.collection('users').createIndex({ email: 1 }, { name: 'User_email_idx' });

    const ir = await introspectSchema(db);
    const users = ir.collection('users')!;

    expect(ir.fromDatabase).toBe(true);
    expect(users.indexes.map(({ id, name, unique }) => ({ id, name, unique }))).toEqual([
      { id: 'User_email_key', name: 'User_email_key', unique: true },
      { id: 'User_email_idx', name: 'User_email_idx', unique: false },
    ]);
  });

  it('introspects indexes with various key types', async () => {
    await db.createCollection('users');
    await db.collection('users').createIndex({ email: 1 }, { unique: true });
    await db.collection('users').createIndex({ lastName: 1, firstName: 1 });
    await db.collection('users').createIndex({ age: -1 });

    const ir = await introspectSchema(db);

    const users = ir.collection('users')!;
    expect(users.indexes).toHaveLength(3);

    const emailIdx = users.indexes.find((i) => i.keys.some((k) => k.field === 'email'))!;
    expect(emailIdx).toBeInstanceOf(MongoSchemaIndex);
    expect(emailIdx.unique).toBe(true);
    expect(emailIdx.keys).toEqual([{ field: 'email', direction: 1 }]);

    const compoundIdx = users.indexes.find((i) => i.keys.some((k) => k.field === 'lastName'))!;
    expect(compoundIdx.keys).toEqual([
      { field: 'lastName', direction: 1 },
      { field: 'firstName', direction: 1 },
    ]);

    const descIdx = users.indexes.find((i) => i.keys.some((k) => k.field === 'age'))!;
    expect(descIdx.keys).toEqual([{ field: 'age', direction: -1 }]);
  });

  it('introspects sparse and TTL index options', async () => {
    await db.createCollection('sessions');
    await db.collection('sessions').createIndex({ token: 1 }, { sparse: true });
    await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

    const ir = await introspectSchema(db);

    const sessions = ir.collection('sessions')!;
    const sparseIdx = sessions.indexes.find((i) => i.keys.some((k) => k.field === 'token'))!;
    expect(sparseIdx.sparse).toBe(true);

    const ttlIdx = sessions.indexes.find((i) => i.keys.some((k) => k.field === 'expiresAt'))!;
    expect(ttlIdx.expireAfterSeconds).toBe(3600);
  });

  it('introspects partial filter expression', async () => {
    await db.createCollection('orders');
    await db
      .collection('orders')
      .createIndex({ status: 1 }, { partialFilterExpression: { status: 'active' } });

    const ir = await introspectSchema(db);

    const orders = ir.collection('orders')!;
    const partialIdx = orders.indexes.find((i) => i.keys.some((k) => k.field === 'status'))!;
    expect(partialIdx.partialFilterExpression).toEqual({ status: 'active' });
  });

  it('gives a reference in a partial filter or a validator as the document it is, not as a DBRef', async () => {
    const owner = { $ref: 'users', $id: 'a' };
    const properties = { owner: { enum: [owner] } };
    await db.createCollection('orders', { validator: { $jsonSchema: { properties } } });
    await db
      .collection('orders')
      .createIndex({ status: 1 }, { partialFilterExpression: { owner: { $eq: owner } } });

    const orders = (await introspectSchema(db)).collection('orders');

    expect(orders?.indexes.map((index) => index.partialFilterExpression)).toStrictEqual([
      { owner: { $eq: owner } },
    ]);
    expect(orders?.validator?.jsonSchema).toStrictEqual({ properties });
  });

  it('keeps the conditions beside a $jsonSchema, with the options of a regular expression', async () => {
    const otherConditions = { $nor: [{ name: new BSONRegExp('a  b', 'ix') }] };
    await db.createCollection('orders', {
      validator: { $jsonSchema: { bsonType: 'object' }, ...otherConditions },
    });
    await db.createCollection('emptied', { validator: {} });

    const ir = await introspectSchema(db);

    expect(ir.collection('orders')?.validator).toMatchObject({
      jsonSchema: { bsonType: 'object' },
      otherConditions,
    });
    expect(ir.collection('emptied')?.validator).toBeUndefined();
  });

  it('introspects validators', async () => {
    await db.createCollection('products', {
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          required: ['name', 'price'],
          properties: {
            name: { bsonType: 'string' },
            price: { bsonType: 'number' },
          },
        },
      },
      validationLevel: 'strict',
      validationAction: 'error',
    });

    const ir = await introspectSchema(db);

    const products = ir.collection('products')!;
    expect(products.validator).toBeInstanceOf(MongoSchemaValidator);
    expect(products.validator!.validationLevel).toBe('strict');
    expect(products.validator!.validationAction).toBe('error');
    expect(products.validator!.jsonSchema).toEqual({
      bsonType: 'object',
      required: ['name', 'price'],
      properties: {
        name: { bsonType: 'string' },
        price: { bsonType: 'number' },
      },
    });
  });

  it('introspects collection options (capped)', async () => {
    await db.createCollection('logs', {
      capped: true,
      size: 1048576,
      max: 1000,
    });

    const ir = await introspectSchema(db);

    const logs = ir.collection('logs')!;
    expect(logs.options).toBeInstanceOf(MongoSchemaCollectionOptions);
    expect(logs.options!.capped).toEqual({ size: 1048576, max: 1000 });
  });

  it("skips Prisma's own collections and the release candidates' _prisma_migrations", async () => {
    for (const name of [
      'prisma_signatures',
      'prisma_config',
      'prisma_ledger',
      '_prisma_migrations',
    ]) {
      await db.createCollection(name);
    }
    await db.createCollection('users');

    const ir = await introspectSchema(db);

    expect(ir.collectionNames).toEqual(['users']);
  });

  it('skips views', async () => {
    await db.createCollection('users');
    await db.createCollection('active_users', {});
    await db.command({
      create: 'user_view',
      viewOn: 'users',
      pipeline: [{ $match: { active: true } }],
    });

    const ir = await introspectSchema(db);

    expect(ir.collection('user_view')).toBeUndefined();
    expect(ir.collection('users')).toBeDefined();
  });

  it('filters out the default _id_ index', async () => {
    await db.createCollection('users');
    await db.collection('users').createIndex({ email: 1 });

    const ir = await introspectSchema(db);

    const users = ir.collection('users')!;
    const idIndex = users.indexes.find((i) => i.keys.some((k) => k.field === '_id'));
    expect(idIndex).toBeUndefined();
    expect(users.indexes).toHaveLength(1);
    expect(users.indexes[0]!.keys[0]!.field).toBe('email');
  });

  it('introspects multiple collections', async () => {
    await db.createCollection('users');
    await db.createCollection('posts');
    await db.collection('users').createIndex({ email: 1 }, { unique: true });
    await db.collection('posts').createIndex({ authorId: 1 });

    const ir = await introspectSchema(db);

    expect(ir.collectionNames).toEqual(['posts', 'users']);
    expect(ir.collection('users')!.indexes).toHaveLength(1);
    expect(ir.collection('posts')!.indexes).toHaveLength(1);
  });

  describe('round-trip with contractToMongoSchemaIR', () => {
    it('produces equivalent IR through contract -> apply -> introspect', async () => {
      const contractIR = new MongoSchemaIR(
        [
          new MongoSchemaCollection({
            name: 'users',
            indexes: [
              new MongoSchemaIndex({
                name: 'email_1',
                keys: [{ field: 'email', direction: 1 }],
                unique: true,
              }),
              new MongoSchemaIndex({
                name: 'lastName_1_firstName_1',
                keys: [
                  { field: 'lastName', direction: 1 },
                  { field: 'firstName', direction: 1 },
                ],
              }),
            ],
          }),
        ],
        { fromDatabase: false },
      );

      await db.createCollection('users');
      await db.collection('users').createIndex({ email: 1 }, { unique: true });
      await db.collection('users').createIndex({ lastName: 1, firstName: 1 });

      const liveIR = await introspectSchema(db);

      const liveUsers = liveIR.collection('users')!;
      const contractUsers = contractIR.collection('users')!;

      expect(liveUsers.indexes).toHaveLength(contractUsers.indexes.length);

      for (const contractIdx of contractUsers.indexes) {
        const matchingLiveIdx = liveUsers.indexes.find(
          (li) => indexLookupKey(li) === indexLookupKey(contractIdx),
        );
        expect(matchingLiveIdx).toBeDefined();
      }
    });
  });

  describe('defensive parsing paths (synthesized inputs)', () => {
    type IndexDoc = Record<string, unknown>;
    type CollectionInfo = Record<string, unknown>;
    interface ShardStatistics {
      readonly building?: readonly string[];
      readonly finished?: readonly string[];
    }

    function makeDb(
      collections: ReadonlyArray<{
        readonly info: CollectionInfo;
        readonly indexes: readonly IndexDoc[];
        /** What each shard's statistics say. Defaults to a single shard that has finished every index. */
        readonly shards?: readonly ShardStatistics[] | Error;
      }>,
    ): Db {
      const named = (name: string) => collections.find((c) => c.info['name'] === name);
      const statisticsOf = (name: string) => {
        const collection = named(name);
        const shards = collection?.shards;
        if (shards instanceof Error) throw shards;
        const finished = collection?.indexes.map((index) => String(index['name'])) ?? [];
        return (shards ?? [{ finished }]).map(({ building = [], finished = [] }) => ({
          indexBuilds: building,
          indexSizes: Object.fromEntries([...building, ...finished].map((index) => [index, 4096])),
        }));
      };
      const fake = {
        databaseName: 'shop',
        listCollections: () => ({
          toArray: async () => collections.map((c) => c.info),
        }),
        collection: (name: string) => ({
          listIndexes: () => ({ toArray: async () => named(name)?.indexes ?? [] }),
          aggregate: () => ({ toArray: async () => statisticsOf(name) }),
        }),
      };
      return fake as unknown as Db;
    }

    it('isDefaultIdIndex returns false when the doc lacks a `key` field', () => {
      expect(isDefaultIdIndex({ name: 'no_key' })).toBe(false);
    });

    it('isDefaultIdIndex returns true for the canonical _id_ index spec', () => {
      expect(isDefaultIdIndex({ key: { _id: 1 } })).toBe(true);
    });

    describe('an index whose build has not ended', () => {
      const introspected = async (shards: readonly ShardStatistics[] | Error) => {
        const ir = await introspectSchema(
          makeDb([
            {
              info: { name: 'users' },
              indexes: [
                { name: '_id_', key: { _id: 1 } },
                { name: 'ready', key: { a: 1 } },
                { name: 'new', key: { b: 1 } },
              ],
              shards,
            },
          ]),
        );
        return ir.collection('users')?.indexes.map(({ name, building }) => ({ name, building }));
      };
      const finished = ['_id_', 'ready', 'new'];
      const unfinished = [
        { name: 'ready', building: undefined },
        { name: 'new', building: true },
      ];

      it('is marked when one of several shards is still building it', async () => {
        expect(
          await introspected([{ finished }, { building: ['new'], finished: ['_id_', 'ready'] }]),
        ).toEqual(unfinished);
      });

      it('counts as finished when no shard is still building it, also if one lacks it', async () => {
        expect(await introspected([{ finished }, { finished: ['_id_', 'ready'] }])).toEqual([
          { name: 'ready', building: undefined },
          { name: 'new', building: undefined },
        ]);
      });

      it('is left out when its build failed after the list of indexes was read, so that no shard has it', async () => {
        expect(await introspected([{ finished: ['_id_', 'ready'] }])).toEqual([
          { name: 'ready', building: undefined },
        ]);
      });

      it('names the permission the user lacks when the server refuses the statistics', async () => {
        const cause = new MongoServerError({ ok: 0, code: 13, errmsg: 'not authorized on shop' });

        await expect(introspected(cause)).rejects.toMatchObject({
          code: 'CONTRACT.INDEX_STATE_READ_FAILED',
          message: 'Could not read whether MongoDB has finished creating the indexes',
          why: 'The database user lacks the permission collStats on database shop. Prisma needs it to see whether MongoDB has finished an index, because MongoDB also lists the unfinished ones, and removes one again if a document violates it.',
          fix: 'Give the database user a role with the permission collStats on database shop, such as the built-in read or readWrite, or add it to the custom role that the user has. Once the user has this permission, run the command again.',
          nextActions: [
            {
              kind: 'user-choice',
              label:
                'Give the database user a role with the permission collStats on database shop, such as the built-in read or readWrite, or add it to the custom role that the user has',
            },
            {
              kind: 'user-choice',
              label: 'Once the user has this permission, run the command again',
            },
          ],
          meta: { database: 'shop', collection: 'users', permission: 'collStats' },
          cause,
        });
      });

      it.each([
        new MongoServerError({ ok: 0, code: 26, errmsg: 'ns does not exist' }),
        new TypeError('a bug'),
        Object.assign(new Error('of something else'), { code: 13 }),
      ])('passes on any other error of the statistics: %s', async (error) => {
        await expect(introspected(error)).rejects.toBe(error);
      });
    });

    it('reads the statistics of each shard from its primary as they are now, a missing field as empty', async () => {
      const aggregate = vi.fn((_pipeline: unknown, _options: unknown) => ({
        toArray: async () => [{ indexBuilds: [], indexSizes: { email_1: 4096 } }],
      }));
      await introspectSchema({
        listCollections: () => ({ toArray: async () => [{ name: 'users' }] }),
        collection: () => ({
          listIndexes: () => ({ toArray: async () => [{ name: 'email_1', key: { email: 1 } }] }),
          aggregate,
        }),
      } as unknown as Db);

      expect(aggregate.mock.calls).toEqual([
        [
          [
            { $collStats: { storageStats: {} } },
            {
              $project: {
                _id: 0,
                indexBuilds: { $ifNull: ['$storageStats.indexBuilds', []] },
                indexSizes: { $ifNull: ['$storageStats.indexSizes', {}] },
              },
            },
          ],
          { readPreference: 'primary', readConcern: { level: 'local' } },
        ],
      ]);
    });

    it('reads no statistics of a collection that has only the index on _id', async () => {
      const ir = await introspectSchema(
        makeDb([
          {
            info: { name: 'logs' },
            indexes: [{ name: '_id_', key: { _id: 1 } }],
            shards: new Error('the statistics were read'),
          },
        ]),
      );

      expect(ir.collection('logs')?.indexes).toEqual([]);
    });

    it('keeps the conditions of a validator without a $jsonSchema', async () => {
      const fakeDb = makeDb([
        {
          info: {
            name: 'audit',
            options: { validator: { $expr: { $gt: ['$amount', 0] } } },
          },
          indexes: [],
        },
      ]);
      const ir = await introspectSchema(fakeDb);
      expect(ir.collection('audit')!.validator).toEqual(
        new MongoSchemaValidator({
          jsonSchema: {},
          otherConditions: { $expr: { $gt: ['$amount', 0] } },
          validationLevel: 'strict',
          validationAction: 'error',
        }),
      );
    });

    it('falls back to validation defaults when level/action are absent', async () => {
      const fakeDb = makeDb([
        {
          info: {
            name: 'products',
            options: { validator: { $jsonSchema: { bsonType: 'object' } } },
          },
          indexes: [],
        },
      ]);
      const ir = await introspectSchema(fakeDb);
      const validator = ir.collection('products')!.validator!;
      expect(validator.validationLevel).toBe('strict');
      expect(validator.validationAction).toBe('error');
    });

    it('returns no collection options when the info has no options bag', async () => {
      const fakeDb = makeDb([{ info: { name: 'plain' }, indexes: [] }]);
      const ir = await introspectSchema(fakeDb);
      expect(ir.collection('plain')!.options).toBeUndefined();
    });

    it('forwards timeseries options when present', async () => {
      const fakeDb = makeDb([
        {
          info: {
            name: 'metrics',
            options: {
              timeseries: { timeField: 'ts', metaField: 'tags', granularity: 'minutes' },
            },
          },
          indexes: [],
        },
      ]);
      const ir = await introspectSchema(fakeDb);
      expect(ir.collection('metrics')!.options!.timeseries).toEqual({
        timeField: 'ts',
        metaField: 'tags',
        granularity: 'minutes',
      });
    });

    it('forwards collation, changeStreamPreAndPostImages, and clusteredIndex options when present', async () => {
      const fakeDb = makeDb([
        {
          info: {
            name: 'configured',
            options: {
              collation: { locale: 'en_US' },
              changeStreamPreAndPostImages: { enabled: true },
              clusteredIndex: { name: 'ix' },
            },
          },
          indexes: [],
        },
      ]);
      const ir = await introspectSchema(fakeDb);
      const opts = ir.collection('configured')!.options!;
      expect(opts.collation).toEqual({ locale: 'en_US' });
      expect(opts.changeStreamPreAndPostImages).toEqual({ enabled: true });
      expect(opts.clusteredIndex).toEqual({ name: 'ix' });
    });

    it('keeps capped options without `max` when max is omitted', async () => {
      const fakeDb = makeDb([
        {
          info: {
            name: 'capped_no_max',
            options: { capped: true, size: 4096 },
          },
          indexes: [],
        },
      ]);
      const ir = await introspectSchema(fakeDb);
      const capped = ir.collection('capped_no_max')!.options!.capped;
      expect(capped).toEqual({ size: 4096 });
    });
  });
});
