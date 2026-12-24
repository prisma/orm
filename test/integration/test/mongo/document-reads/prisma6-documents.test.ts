import mongo from '@internal/mongo/runtime';
import { contractFromJson } from '@internal/mongo/static';
import { timeouts } from '@repo/test-utils';
import {
  Binary,
  Decimal128,
  type Document,
  Double,
  Int32,
  Long,
  MongoClient,
  ObjectId,
  Timestamp,
} from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Contract } from './_fixture/generated/contract';
import contractJson from './_fixture/generated/contract.json' with { type: 'json' };

const HEX = '64aa64aa64aa64aa64aa64aa';
const ID = new ObjectId(HEX);
const MISSING: unique symbol = Symbol('no key');

type Field = Exclude<
  keyof Contract['domain']['namespaces']['unbound']['models']['T']['fields'],
  'id'
>;

let replSet: MongoMemoryReplSet;
let client: MongoClient;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    instanceOpts: [
      { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
    ],
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = await new MongoClient(replSet.getUri()).connect();
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

const stored = () => client.db('prisma6').collection<{ _id: ObjectId }>('T');
const database = () =>
  mongo({
    contract: contractFromJson<Contract>(contractJson),
    mongoClient: client,
    dbName: 'prisma6',
  });

beforeEach(async () => {
  await stored().deleteMany({});
});

/** What a read of `field` alone gives for a document that stores `value` in it: the value, or the problem its error names. */
async function readOf(field: Field, value: unknown): Promise<unknown> {
  await stored().insertOne({ _id: ID, ...(value === MISSING ? {} : { [field]: value }) });
  return database()
    .orm.T.select(field)
    .first()
    .then(
      (row) => ({ value: (row as Record<string, unknown>)[field] }),
      (error: { code: string; details: Record<string, unknown> }) => {
        expect(error).toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
          details: { collection: 'T', documentId: HEX },
        });
        return error.details['reason'];
      },
    );
}

describe('documents Prisma 6 wrote or read, with the contract of the Prisma 6 schema', () => {
  it.each<[Field, string, unknown, unknown]>([
    ['tags', 'missing', MISSING, []],
    ['tags', 'null', null, []],
    ['points', 'missing', MISSING, []],
    ['points', 'null', null, []],
    ['point', 'without its list', { x: Long.fromNumber(1) }, { x: 1, s: [] }],
    ['point', 'with a null list', { x: Long.fromNumber(1), s: null }, { x: 1, s: [] }],
    [
      'points',
      'without the list of a member',
      [{ x: Long.fromNumber(1) }, { x: Long.fromNumber(2), s: ['a'] }],
      [
        { x: 1, s: [] },
        { x: 2, s: ['a'] },
      ],
    ],
    ['so', 'missing', MISSING, null],
    ['pointo', 'missing', MISSING, null],
    ['i', 'double 5.0', new Double(5), 5],
    ['i', 'int', new Int32(5), 5],
    ['i', 'long 2^40', Long.fromNumber(2 ** 40), 2 ** 40],
    ['f', 'int', new Int32(5), 5],
    ['f', 'long', Long.fromNumber(5), 5],
    ['big', 'int', new Int32(5), 5n],
    ['big', 'double 5.0, which Prisma 6 refuses', new Double(5), 5n],
    ['role', 'a member', 'ADMIN', 'ADMIN'],
  ])('%s <- %s reads', async (field, _label, value, read) => {
    expect(await readOf(field, value)).toEqual({ value: read });
  });

  it.each<[Field, string, unknown, string]>([
    ['s', 'int', new Int32(5), 'value-refused'],
    ['s', 'bool', true, 'value-refused'],
    ['s', 'date', new Date(0), 'value-refused'],
    ['s', 'null', null, 'null-value'],
    ['s', 'missing', MISSING, 'missing-value'],
    ['so', 'int', new Int32(5), 'value-refused'],
    ['i', 'string', '5', 'value-refused'],
    ['i', 'null', null, 'null-value'],
    ['f', 'decimal', Decimal128.fromString('5.5'), 'value-refused'],
    ['f', 'string', '5', 'value-refused'],
    ['b', 'int 1', new Int32(1), 'value-refused'],
    ['b', 'string', 'true', 'value-refused'],
    ['big', 'double 5.5', new Double(5.5), 'value-refused'],
    ['big', 'string', '5', 'value-refused'],
    ['dt', 'string', '2024-01-01T00:00:00.000Z', 'value-refused'],
    ['dt', 'long', Long.fromNumber(1700000000000), 'value-refused'],
    ['oid', 'other string', 'x', 'value-refused'],
    ['bytes', 'string', 'x', 'value-refused'],
    ['role', 'not a member', 'OWNER', 'not-an-enum-member'],
    ['role', 'int', new Int32(1), 'value-refused'],
    ['json', 'missing', MISSING, 'missing-value'],
    ['tags', 'one string', 'a', 'not-a-list'],
    ['tags', '[1]', [new Int32(1)], 'value-refused'],
    ['tags', "['a', null]", ['a', null], 'null-value'],
    ['point', 'missing', MISSING, 'missing-value'],
    ['point', 'null', null, 'null-value'],
    ['point', 'string', 'x', 'not-a-document'],
    ['point', 'without its int', { s: [] }, 'missing-value'],
    ['point', 'array', [{ x: Long.fromNumber(1), s: [] }], 'not-a-document'],
    ['points', 'one document', { x: Long.fromNumber(1), s: [] }, 'not-a-list'],
  ])('%s <- %s fails, as in Prisma 6', async (field, _label, value, reason) => {
    expect(await readOf(field, value)).toBe(reason);
  });

  /** The values Prisma 6 reads and Prisma 8 refuses. The upgrade instructions list each; a UUID in a `Bytes` field is left to the project that changes `Binary`. */
  it.each<[Field, string, unknown, string]>([
    ['s', 'objectId', new ObjectId(HEX), 'value-refused'],
    ['oid', 'hex string', HEX, 'value-refused'],
    ['i', 'double 5.5', new Double(5.5), 'value-refused'],
    ['i32', 'double 5.5', new Double(5.5), 'value-refused'],
    ['i32', 'long 2^40', Long.fromNumber(2 ** 40), 'value-refused'],
    ['dt', 'timestamp', new Timestamp({ t: 1700000000, i: 1 }), 'value-refused'],
    ['points', '[null]', [null], 'null-value'],
    ['pointo', 'string', 'x', 'not-a-document'],
    ['json', 'date', new Date(0), 'value-refused'],
  ])('%s <- %s fails, where Prisma 6 reads it', async (field, _label, value, reason) => {
    expect(await readOf(field, value)).toBe(reason);
  });

  it('does not find a filled list by a filter until it is written', async () => {
    await stored().insertOne({ _id: ID });
    const db = database();
    const found = () => db.orm.T.where({ tags: [] }).select('id', 'tags').all().toArray();
    const read = () => db.orm.T.select('id', 'tags').all().toArray();

    expect(await found()).toEqual([]);
    expect(await read()).toEqual([{ id: HEX, tags: [] }]);

    await stored().insertMany([
      { _id: new ObjectId(), tags: null },
      { _id: new ObjectId(), tags: ['a', null] },
    ] as never);
    // `tags: null` alone also matches a list with a null in it, and would empty that list.
    const { modifiedCount } = await stored().updateMany(
      { tags: { $eq: null, $not: { $type: 'array' } } },
      { $set: { tags: [] } },
    );
    expect(modifiedCount).toBe(2);
    expect(await stored().findOne({ tags: 'a' })).toMatchObject({ tags: ['a', null] });
    await stored().deleteMany({ _id: { $ne: ID } });

    expect(await found()).toEqual([{ id: HEX, tags: [] }]);
    expect(await read()).toEqual([{ id: HEX, tags: [] }]);
  });

  // The commands are those of "Write the lists Prisma 6 left out" in skills/prisma-8/references/queries-mongo.md.
  it('writes the lists missing inside composite values, and changes nothing else', async () => {
    const missing = { $eq: null, $not: { $type: 'array' } };
    const kept = [
      {},
      { point: null },
      { point: { x: 1, s: ['a', null] } },
      { point: [{ x: 1 }] },
      { points: null },
      { points: [null, 5, { s: ['a', null] }, { s: 'b' }] },
    ];
    const lacking = [
      { point: { x: 1 } },
      { point: { x: 1, s: null } },
      { points: [null, { x: 1 }, { x: 2, s: null }, { x: 3, s: ['a'] }] },
    ];
    await stored().insertMany(
      [...kept, ...lacking].map((d) => ({ ...d, _id: new ObjectId() })) as never,
    );

    await stored().updateMany(
      { point: { $type: 'object', $not: { $type: 'array' } }, 'point.s': missing },
      { $set: { 'point.s': [] } },
    );
    await stored().updateMany(
      { points: { $elemMatch: { s: missing } } },
      { $set: { 'points.$[point].s': [] } },
      { arrayFilters: [{ point: { $type: 'object' }, 'point.s': missing }] },
    );

    expect(
      await stored()
        .find({}, { projection: { _id: 0 } })
        .toArray(),
    ).toEqual([
      ...kept,
      { point: { x: 1, s: [] } },
      { point: { x: 1, s: [] } },
      { points: [null, { x: 1, s: [] }, { x: 2, s: [] }, { x: 3, s: ['a'] }] },
    ]);
  });

  it('writes the lists missing in a list inside a list, and changes nothing else', async () => {
    const missing = { $eq: null, $not: { $type: 'array' } };
    const others = [null, 5, {}, { rooms: null }, { rooms: [] }];
    const kept = [
      {},
      { homes: null },
      { homes: others },
      { homes: [{ rooms: [null, { tags: ['a', null] }] }] },
    ];
    const lacking = {
      homes: [...others, { rooms: [null, { n: 1 }, { tags: null }, { tags: ['a'] }] }],
    };
    await stored().insertMany(
      [...kept, lacking].map((d) => ({ ...d, _id: new ObjectId() })) as never,
    );

    const { modifiedCount } = await stored().updateMany(
      { homes: { $elemMatch: { rooms: { $elemMatch: { tags: missing } } } } },
      { $set: { 'homes.$[home].rooms.$[room].tags': [] } },
      {
        arrayFilters: [
          { 'home.rooms': { $type: 'array' } },
          { room: { $type: 'object' }, 'room.tags': missing },
        ],
      },
    );

    expect(modifiedCount).toBe(1);
    expect(
      await stored()
        .find({}, { projection: { _id: 0 } })
        .toArray(),
    ).toEqual([
      ...kept,
      { homes: [...others, { rooms: [null, { n: 1, tags: [] }, { tags: [] }, { tags: ['a'] }] }] },
    ]);
  });

  it.each<[Field, unknown, Document, readonly Document[] | Document, unknown]>([
    [
      'tags',
      'a',
      { tags: { $exists: true, $ne: null, $not: { $type: 'array' } } },
      [{ $set: { tags: ['$tags'] } }],
      ['a'],
    ],
    [
      'points',
      [null, { x: Long.fromNumber(1), s: [] }],
      { points: { $elemMatch: { $eq: null } } },
      { $pull: { points: null } },
      [{ x: 1, s: [] }],
    ],
    ['i', new Double(5.5), {}, [{ $set: { i: { $toLong: { $trunc: '$i' } } } }], 5],
    ['i32', new Double(5.5), {}, [{ $set: { i32: { $toInt: { $trunc: '$i32' } } } }], 5],
    ['i', '5', { i: { $type: 'string' } }, [{ $set: { i: { $toLong: '$i' } } }], 5],
    ['oid', HEX, { oid: { $type: 'string' } }, [{ $set: { oid: { $toObjectId: '$oid' } } }], HEX],
    [
      'dt',
      new Timestamp({ t: 1700000000, i: 1 }),
      { dt: { $type: 'timestamp' } },
      [{ $set: { dt: { $toDate: '$dt' } } }],
      new Date(1700000000000),
    ],
  ])(
    'reads %s once a query of the upgrade instructions has repaired it: %#',
    async (field, value, filter, update, read) => {
      expect(await readOf(field, value)).toEqual(expect.any(String));
      const { modifiedCount } = await stored().updateMany(filter, update as Document);
      expect(modifiedCount).toBe(1);
      expect(await database().orm.T.select(field).first()).toEqual({ [field]: read });
    },
  );

  it('writes nothing back when it fills a list', async () => {
    await stored().insertOne({ _id: ID });
    await database().orm.T.select('tags').all();
    expect(await stored().find().toArray()).toEqual([{ _id: ID }]);
  });

  it('reads bytes', async () => {
    expect(await readOf('bytes', new Binary(new Uint8Array([1, 2])))).toEqual({
      value: new Uint8Array([1, 2]),
    });
  });
});
