import { defineContract, field, model, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { mongoCodecDescriptors } from '@internal/target-mongo/codecs';
import { timeouts } from '@repo/test-utils';
import {
  Binary,
  BSONSymbol,
  Code,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  MongoClient,
  type MongoClientOptions,
  ObjectId,
  Timestamp,
} from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** One field per codec of the target, named after its type. */
const fields = {
  ObjectId: field.scalar(type.ObjectId()),
  BsonString: field.scalar(type.BsonString()),
  Double: field.scalar(type.Double()),
  Int32: field.scalar(type.Int32()),
  Bool: field.scalar(type.Bool()),
  DateJsDate: field.scalar(type.DateJsDate()),
  DateInstant: field.scalar(type.DateInstant()),
  DateInstantString: field.scalar(type.DateInstantString()),
  DateString: field.scalar(type.DateString()),
  DateTemporal: field.scalar(type.DateTemporal()),
  TimeString: field.scalar(type.TimeString()),
  TimeTemporal: field.scalar(type.TimeTemporal()),
  DurationString: field.scalar(type.DurationString()),
  Vector: field.scalar(type.Vector()),
  Int64BigInt: field.scalar(type.Int64BigInt()),
  Int64Number: field.scalar(type.Int64Number()),
  Decimal128: field.scalar(type.Decimal128()),
  Decimal128BigNumber: field.scalar(type.Decimal128BigNumber()),
  Binary: field.scalar(type.Binary()),
  PlainJson: field.scalar(type.PlainJson()),
  Bson: field.scalar(type.Bson()),
};
type TypeName = keyof typeof fields;
const TYPE_NAMES = Object.keys(fields) as TypeName[];

const contract = defineContract({
  models: {
    Stored: model('Stored', {
      collection: 'stored',
      fields: { _id: field.scalar(type.String()), ...fields },
    }),
  },
});

const DATES = ['DateJsDate', 'DateInstant', 'DateInstantString'] as const;
const DAYS = [...DATES, 'DateString', 'DateTemporal'] as const;
const NUMBERS = ['Double', 'Int64BigInt', 'Int64Number', 'PlainJson'] as const;

/** Each stored value, with the types beside `Bson` that read it. Every other type refuses it. */
const STORED: Readonly<Record<string, readonly [value: unknown, readBy: readonly TypeName[]]>> = {
  'double 1.5': [new Double(1.5), ['Double', 'PlainJson']],
  'double 5.0': [new Double(5), [...NUMBERS, 'Int32']],
  'double 2^53': [new Double(2 ** 53), ['Double', 'PlainJson']],
  'double NaN': [new Double(Number.NaN), ['Double']],
  'int 5': [new Int32(5), [...NUMBERS, 'Int32']],
  'long 5': [Long.fromNumber(5), [...NUMBERS, 'Int32']],
  'long 2^40': [Long.fromNumber(2 ** 40), NUMBERS],
  'long 2^53 + 1': [Long.fromBigInt(2n ** 53n + 1n), ['Int64BigInt']],
  'decimal 5.5': [Decimal128.fromString('5.5'), ['Decimal128', 'Decimal128BigNumber']],
  'string x': ['x', ['BsonString', 'PlainJson']],
  'string 5': ['5', ['BsonString', 'PlainJson']],
  'string of an ObjectId': ['65f0000000000000000000a1', ['BsonString', 'PlainJson']],
  'string of a time': ['09:30:00.000', ['BsonString', 'PlainJson', 'TimeString', 'TimeTemporal']],
  'string of a duration': ['PT1H', ['BsonString', 'PlainJson', 'DurationString']],
  'string of a date': ['2024-02-29', ['BsonString', 'PlainJson']],
  'symbol x': [new BSONSymbol('x'), ['BsonString', 'PlainJson']],
  bool: [true, ['Bool', 'PlainJson']],
  'date at midnight': [new Date('2024-02-29T00:00:00.000Z'), DAYS],
  'date with a time': [new Date('2024-02-29T09:30:00.000Z'), DATES],
  timestamp: [new Timestamp({ t: 1, i: 1 }), []],
  objectId: [new ObjectId('65f0000000000000000000a1'), ['ObjectId']],
  binData: [new Binary(new Uint8Array([1, 2])), ['Binary']],
  regex: [/a/, []],
  javascript: [new Code('1'), []],
  'javascript with a scope': [new Code('1', { a: 1 }), []],
  minKey: [new MinKey(), []],
  maxKey: [new MaxKey(), []],
  'array of numbers': [
    [new Double(1.5), new Int32(2), Long.fromNumber(3)],
    ['Vector', 'PlainJson'],
  ],
  'array of strings': [['a'], ['PlainJson']],
  'empty array': [[], ['Vector', 'PlainJson']],
  'array of dates': [[new Date(0)], []],
  object: [{ a: new Int32(1) }, ['PlainJson']],
  'object with $ref and $id': [{ $ref: 'posts', $id: 'p1' }, ['PlainJson']],
  null: [null, []],
};

const CLIENTS: Readonly<Record<string, MongoClientOptions>> = {
  'the default options': {},
  'promoteValues: false': { promoteValues: false },
  'promoteLongs: false': { promoteLongs: false },
  'useBigInt64: true': { useBigInt64: true },
};

let replSet: MongoMemoryReplSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    instanceOpts: [
      { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
    ],
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  await using client = await new MongoClient(replSet.getUri()).connect();
  await client
    .db('types')
    .collection<{ _id: string }>('stored')
    .insertMany([
      ...Object.entries(STORED).map(([label, [value]]) => ({
        _id: label,
        ...Object.fromEntries(TYPE_NAMES.map((name) => [name, value])),
      })),
      { _id: 'missing' },
    ]);
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

describe.each(Object.entries(CLIENTS))('with %s', (_options, options) => {
  it(
    'each type reads the values it holds and refuses every other',
    async () => {
      await using client = await new MongoClient(replSet.getUri(), options).connect();
      const db = mongo({ contract, mongoClient: client, dbName: 'types' });
      const codecOf = Object.fromEntries(
        mongoCodecDescriptors.map((descriptor) => [
          descriptor.codecId,
          descriptor.factory(undefined)({ name: descriptor.codecId }),
        ]),
      );
      const modelFields = contract.domain.namespaces.unbound.models.Stored.fields;

      const read: Record<string, string[]> = {};
      for (const label of [...Object.keys(STORED), 'missing']) {
        const readBy: string[] = [];
        for (const name of TYPE_NAMES) {
          const row = await db.orm.stored
            .where({ _id: label })
            .select(name)
            .first()
            .catch((error: unknown) => {
              expect(error).toMatchObject({
                code: 'RUNTIME.DECODE_FAILED',
                details: { path: name, documentId: JSON.stringify(label) },
              });
              return undefined;
            });
          if (row === undefined) continue;
          const value: unknown = (row as Record<string, unknown> | null)?.[name];
          const codec = codecOf[modelFields[name].type.codecId];
          // `Bson` returns the bigint a client with useBigInt64 reads, which its write does not take.
          if (typeof value !== 'bigint' || name !== 'Bson') {
            await expect(
              codec?.toWire(value, {}),
              `${name} writes ${label}`,
            ).resolves.toBeDefined();
          }
          readBy.push(name);
        }
        read[label] = readBy.sort();
      }

      expect(read).toEqual({
        ...Object.fromEntries(
          Object.entries(STORED).map(([label, [value, readBy]]) => [
            label,
            [...readBy, ...(value === null ? [] : ['Bson'])].sort(),
          ]),
        ),
        missing: [],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
