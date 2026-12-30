import type { ExtensionPackRef } from '@internal/framework-components/components';
import { defineContract } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { mongoCodec, mongoCodecDescriptor } from '@internal/mongo-codec';
import { mongoDataType } from '@internal/mongo-contract/data-type';
import type { MongoRuntimeExtensionDescriptor } from '@internal/mongo-runtime';
import { timeouts } from '@repo/test-utils';
import { Binary, BSON, Decimal128, type Document, Long, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type UpsertServer } from './setup';

/** A value whose codec stores `wire`. */
class Custom {
  constructor(readonly wire: unknown) {}
}

const customType = mongoDataType('custom/value', { bsonTypes: ['string'], read: (json) => json });

const customCodec = mongoCodec({
  typeId: 'custom/value@1',
  dataType: customType,
  toWire: (value: Custom) => value.wire,
  fromWire: (wire: unknown) => new Custom(wire),
  toDataTypeValue: (value) => customType.valueFrom(String(value.wire), {}),
  fromDataTypeValue: (value) => new Custom(value.value),
});

type CustomCodecTypes = {
  readonly 'custom/value@1': { readonly input: Custom; readonly output: Custom };
};

const customPackMeta = {
  kind: 'extension',
  id: 'custom',
  familyId: 'mongo',
  targetId: 'mongo',
  version: '0.0.1',
  dataTypes: [customType],
  authoring: {
    type: {
      custom: { Value: { kind: 'typeConstructor', output: { codecId: 'custom/value@1' } } },
    },
  },
  types: {
    codecTypes: { codecDescriptors: [mongoCodecDescriptor(customCodec, { traits: ['equality'] })] },
  },
} as const satisfies ExtensionPackRef<'mongo', 'mongo'>;

const customPack: typeof customPackMeta & { readonly __codecTypes?: CustomCodecTypes } =
  customPackMeta;

const customRuntime: MongoRuntimeExtensionDescriptor<'mongo'> = {
  ...customPackMeta,
  create: () => ({ familyId: 'mongo', targetId: 'mongo' }),
};

const contract = defineContract(
  { extensions: { custom: customPack } },
  ({ field, model, type, valueObject }) => {
    const Entry = valueObject('Entry', { fields: { value: field.scalar(type.custom.Value()) } });
    return {
      valueObjects: { Entry },
      models: {
        Doc: model('Doc', {
          collection: 'docs',
          fields: {
            id: field.scalar(type.String()).mongo({ field: '_id' }),
            custom: field.scalar(type.custom.Value()).many(),
            entries: field.valueObject(Entry).many(),
            objectIds: field.scalar(type.ObjectId()).many(),
            dates: field.scalar(type.DateTime()).many(),
            decimals: field.scalar(type.Decimal({ as: 'string' })).many(),
            int64s: field.scalar(type.BigInt()).many(),
            bytes: field.scalar(type.Bytes()).many(),
          },
        }),
      },
    };
  },
);

const DB_NAME = 'custom_codec';

describe('Mongo upsert, pull through a codec', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let server: UpsertServer;
  let orm: ReturnType<typeof ormOver>;

  const ormOver = (mongoClient: UpsertServer['client']) =>
    mongo({ contract, mongoClient, dbName: DB_NAME, extensions: [customRuntime] }).orm.docs;

  beforeAll(async () => {
    server = await startServer();
    orm = ormOver(server.client);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(() => server?.stop(), timeouts.spinUpMongoMemoryServer);

  type Update = Parameters<typeof orm.updateFirst>[0];

  const empty = {
    custom: [],
    entries: [],
    objectIds: [],
    dates: [],
    decimals: [],
    int64s: [],
    bytes: [],
  };

  const docs = () =>
    server.client.db(DB_NAME).collection<Document & { _id: string }>('docs', {
      promoteValues: false,
    });

  async function store(document: Document): Promise<string> {
    const id = new ObjectId().toHexString();
    await docs().insertOne({ _id: id, ...empty, ...document });
    return id;
  }

  async function storedText(id: string): Promise<string> {
    const { _id, ...rest } = (await docs().findOne({ _id: id })) ?? { _id: id };
    return BSON.EJSON.stringify(rest, { relaxed: false });
  }

  const upsert = (id: string, update: Update) =>
    orm.where({ id }).upsert({ create: { id, ...empty }, update });

  async function expectSameRemoval(document: Document, update: Update) {
    const [untouched, updated, upserted] = [
      await store(document),
      await store(document),
      await store(document),
    ];
    await orm.where({ id: updated }).updateFirst(update);
    await upsert(upserted, update);
    expect(await storedText(updated)).not.toBe(await storedText(untouched));
    expect(await storedText(upserted)).toBe(await storedText(updated));
  }

  const red = { name: 'red' };
  const redMade = { name: 'red', made: 1 };
  const blue = { name: 'blue' };

  it.each<[string, Document, Update, string]>([
    [
      'a document',
      { custom: [red, redMade, blue] },
      (u) => [u.custom.pull(new Custom(red))],
      'custom',
    ],
    [
      'a regular expression',
      { custom: ['apple', 'pear'] },
      (u) => [u.custom.pull(new Custom(/^a/))],
      'custom',
    ],
    [
      'a regular expression in a member',
      { entries: [{ value: 'apple' }, { value: 'pear' }] },
      (u) => [u.entries.pull({ value: new Custom(/^a/) })],
      'entries.value',
    ],
  ])(
    'refuses a value stored as %s, which updateFirst uses as a condition',
    async (_, document, update, path) => {
      const [updated, upserted] = [await store(document), await store(document)];
      const before = await storedText(upserted);
      await orm.where({ id: updated }).updateFirst(update);
      expect(await storedText(updated)).not.toBe(before);
      await expect(upsert(upserted, update)).rejects.toThrow(
        `upsert() cannot apply pull to "${path}": its codec encodes the value to a document or a regular expression, which it cannot match. Set the whole field instead, or use updateFirst for this change, which inserts nothing when no document matches.`,
      );
      expect(await storedText(upserted)).toBe(before);
    },
  );

  it.each<[string, Document, Update, Document]>([
    [
      'push',
      { custom: ['a'] },
      (u) => [u.custom.push(new Custom({ $each: ['b'] }))],
      { custom: ['a', { $each: ['b'] }] },
    ],
    [
      'addToSet',
      { custom: ['a'] },
      (u) => [u.custom.addToSet(new Custom({ $each: ['b'] }))],
      { custom: ['a', { $each: ['b'] }] },
    ],
    [
      'pull by a member',
      { entries: [{ value: 'a' }, { value: { $ne: 'b' } }] },
      (u) => [u.entries.pull({ value: new Custom({ $ne: 'b' }) })],
      { entries: [{ value: 'a' }] },
    ],
  ])(
    'takes a value stored as an operator as data, in a %s',
    async (_, document, update, expected) => {
      const id = await store(document);
      await upsert(id, update);
      expect(JSON.parse(await storedText(id))).toEqual({ ...empty, ...expected });
    },
  );

  it('inserts create when the pull is one it refuses on a match', async () => {
    const id = new ObjectId().toHexString();
    await upsert(id, (u) => [u.custom.pull(new Custom(red))]);
    expect(await storedText(id)).toBe(BSON.EJSON.stringify(empty, { relaxed: false }));
  });

  const objectId = new ObjectId();
  it.each<[string, Document, Update]>([
    [
      'a text of a custom codec',
      { custom: ['apple', 'pear'] },
      (u) => [u.custom.pull(new Custom('apple'))],
    ],
    [
      'a list of a custom codec',
      { custom: [['apple'], 'apple'] },
      (u) => [u.custom.pull(new Custom(['apple']))],
    ],
    [
      'a document in a member',
      { entries: [{ value: red }, { value: redMade }, { value: [red] }] },
      (u) => [u.entries.pull({ value: new Custom(red) })],
    ],
    [
      'null in a member',
      { entries: [{}, { value: null }, { value: [null] }, { value: 'apple' }] },
      (u) => [u.entries.pull({ value: new Custom(null) })],
    ],
    [
      'null of a custom codec',
      { custom: [null, 'apple'] },
      (u) => [u.custom.pull(new Custom(null))],
    ],
    [
      'an ObjectId',
      { objectIds: [objectId, new ObjectId()] },
      (u) => [u.objectIds.pull(objectId.toHexString())],
    ],
    ['a date', { dates: [new Date(5), new Date(6)] }, (u) => [u.dates.pull(new Date(5))]],
    [
      'a Decimal128',
      { decimals: [Decimal128.fromString('1.50'), Decimal128.fromString('2')] },
      (u) => [u.decimals.pull('1.5')],
    ],
    [
      'a 64-bit integer',
      { int64s: [Long.fromBigInt(9007199254740993n), Long.fromBigInt(1n)] },
      (u) => [u.int64s.pull(9007199254740993n)],
    ],
    [
      'binary data',
      { bytes: [new Binary(Buffer.from('x')), new Binary(Buffer.from('y'))] },
      (u) => [u.bytes.pull(new Uint8Array(Buffer.from('x')))],
    ],
  ])('removes what updateFirst removes, for %s', async (_, document, update) => {
    await expectSameRemoval(document, update);
  });
});
