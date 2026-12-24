import { type DataTypeValue, dataType, readJsonString } from '@internal/framework-components/codec';
import { isRuntimeError, runtimeError } from '@internal/framework-components/runtime';
import { type MongoCodecRegistry, mongoCodec, newMongoCodecRegistry } from '@internal/mongo-codec';
import { mongoDataType } from '@internal/mongo-contract/data-type';
import { assertShapeCodecs } from '@internal/mongo-query-ast/document-reads';
import type { MongoFieldShape, MongoResultShape } from '@internal/mongo-query-ast/execution';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { decodeMongoRow } from '../../src/codecs/decoding';

const REPAIR =
  'Repair the stored value, change the type of the field to one that holds it, or leave the field out of the read. db.raw reads the document as it is stored.';

const text = { kind: 'leaf', codecId: 'test/text@1', nullable: false } as const;
const anything = { kind: 'leaf', codecId: 'test/any@1', nullable: false } as const;
const texts = { kind: 'array', nullable: false, element: text } as const;
const filledTexts = { ...texts, whenMissing: { kind: 'empty-list' } } as const;
const address = { kind: 'document', nullable: false, fields: { city: text, tags: texts } } as const;

function registry(): MongoCodecRegistry {
  const codecs = newMongoCodecRegistry();
  codecs.register(
    mongoCodec({
      typeId: 'test/text@1',
      dataType: dataType('test/text', { read: (json) => readJsonString('test/text', json) }),
      toWire: (value: string) => value,
      fromWire: (wire: string) => {
        if (typeof wire !== 'string') throw new Error('not text');
        return wire;
      },
      fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
    }),
  );
  codecs.register(
    mongoCodec({
      typeId: 'test/any@1',
      dataType: mongoDataType('test/any', { read: (json) => json, bsonTypes: [] }),
      toWire: (value) => value,
      fromWire: (wire) => wire,
      toDataTypeValue: () => {
        throw new Error('unused');
      },
      fromDataTypeValue: (value) => value.value,
    }),
  );
  codecs.register(
    mongoCodec({
      typeId: 'test/amount@1',
      dataType: mongoDataType('test/amount', {
        read: (json) => json,
        bsonTypes: ['decimal'],
        equalityKey: (json) => String(Number(json)),
      }),
      toWire: (value: string) => value,
      fromWire: (wire: string) => wire,
      fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
    }),
  );
  return codecs;
}

function documentOf(fields: Record<string, MongoFieldShape>): MongoResultShape {
  return { kind: 'document', fields };
}

function decode(row: unknown, fields: Record<string, MongoFieldShape>): Promise<unknown> {
  return decodeMongoRow(row, documentOf(fields), registry(), 'users');
}

async function failureOf(read: Promise<unknown>) {
  const error = await read.then(
    () => expect.unreachable('the read fails'),
    (failure: unknown) => failure,
  );
  if (!isRuntimeError(error)) throw error;
  const { code, message, details } = error;
  return { code, message, details };
}

const at = { collection: 'users', documentId: '1' };

describe('decodeMongoRow refuses a document that does not fit its shape', () => {
  it('names a required field the document has no value for', async () => {
    expect(await failureOf(decode({ _id: 1 }, { name: text }))).toEqual({
      code: 'RUNTIME.DECODE_FAILED',
      message: `Failed to decode field name of the document with _id 1 in collection 'users': the document has no value for the field, and the field is required. ${REPAIR}`,
      details: { ...at, reason: 'missing-value', path: 'name', codec: 'test/text@1' },
    });
  });

  it('names a required field that holds null', async () => {
    expect(await failureOf(decode({ _id: 1, name: null }, { name: text }))).toEqual({
      code: 'RUNTIME.DECODE_FAILED',
      message: `Failed to decode field name of the document with _id 1 in collection 'users': the document holds null, and the field is required. ${REPAIR}`,
      details: {
        ...at,
        reason: 'null-value',
        path: 'name',
        codec: 'test/text@1',
        wirePreview: 'null',
      },
    });
  });

  it.each([
    ['a list', texts, 'missing-value', undefined],
    ['a list that is null', texts, 'null-value', null],
    ['an embedded document', address, 'missing-value', undefined],
    ['an embedded document that is null', address, 'null-value', null],
  ] as const)('refuses %s that is required', async (_what, shape, reason, stored) => {
    const row = stored === undefined ? { _id: 1 } : { _id: 1, f: stored };
    const { details } = await failureOf(decode(row, { f: shape }));
    expect(details).toEqual({
      ...at,
      reason,
      path: 'f',
      ...(stored === null ? { wirePreview: 'null' } : {}),
    });
  });

  it('refuses a null list member whose elements are required', async () => {
    expect(await failureOf(decode({ _id: 1, tags: ['a', null] }, { tags: texts }))).toEqual({
      code: 'RUNTIME.DECODE_FAILED',
      message: `Failed to decode field tags.1 of the document with _id 1 in collection 'users': the list holds null, and its elements are required. ${REPAIR}`,
      details: {
        ...at,
        reason: 'null-value',
        path: 'tags.1',
        codec: 'test/text@1',
        wirePreview: 'null',
      },
    });
  });

  it('reads a null list member whose type holds null, and refuses null for a required field of it', async () => {
    const list: MongoFieldShape = { kind: 'array', nullable: false, element: anything };
    expect(await decode({ all: [1, null] }, { all: list })).toEqual({ all: [1, null] });
    expect(await failureOf(decode({ _id: 1, one: null }, { one: anything }))).toMatchObject({
      details: { reason: 'null-value', path: 'one' },
    });
  });

  it('refuses a null list member whose type is stored as BSON types without null', async () => {
    const amount = { kind: 'leaf', codecId: 'test/amount@1', nullable: false } as const;
    const amounts: MongoFieldShape = { kind: 'array', nullable: false, element: amount };
    expect(await failureOf(decode({ _id: 1, all: [null] }, { all: amounts }))).toMatchObject({
      details: { reason: 'null-value', path: 'all.0', codec: 'test/amount@1' },
    });
  });

  it('ends the reason of a codec with one full stop', async () => {
    const codecs = registry();
    codecs.register(
      mongoCodec({
        typeId: 'test/refuses@1',
        dataType: dataType('test/refuses', { read: (json) => json }),
        toWire: (value: string) => value,
        fromWire: (): string => {
          throw new Error('Not today.');
        },
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const f: MongoFieldShape = { kind: 'leaf', codecId: 'test/refuses@1', nullable: false };
    expect(
      await failureOf(decodeMongoRow({ _id: 1, f: 1 }, documentOf({ f }), codecs, 'users')),
    ).toMatchObject({
      message: `Failed to decode field f of the document with _id 1 in collection 'users' with codec 'test/refuses@1': Not today. ${REPAIR}`,
    });
  });

  it('keeps the details of a codec that refuses with a runtime error, under other names than its own', async () => {
    const refusal = runtimeError('RUNTIME.DECODE_FAILED', 'Too loud.', { loud: 1, reason: 'loud' });
    const codecs = newMongoCodecRegistry();
    codecs.register(
      mongoCodec({
        typeId: 'test/quiet@1',
        dataType: dataType('test/quiet', { read: (json) => json }),
        toWire: (value: string) => value,
        fromWire: (): string => {
          throw refusal;
        },
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const f: MongoFieldShape = { kind: 'leaf', codecId: 'test/quiet@1', nullable: false };
    const read = decodeMongoRow({ _id: 1, f: 'HI' }, documentOf({ f }), codecs, 'users');
    await expect(read).rejects.toMatchObject({
      details: { ...at, loud: 1, reason: 'value-refused', path: 'f', codec: 'test/quiet@1' },
      cause: refusal,
    });
  });

  it('refuses a value that is not a list where one belongs', async () => {
    expect(await failureOf(decode({ _id: 1, tags: 'a' }, { tags: texts }))).toEqual({
      code: 'RUNTIME.DECODE_FAILED',
      message: `Failed to decode field tags of the document with _id 1 in collection 'users': the field holds a list, and a is stored. ${REPAIR}`,
      details: { ...at, reason: 'not-a-list', path: 'tags', wirePreview: 'a' },
    });
  });

  it.each([
    ['a list', [{ city: 'Paris', tags: [] }]],
    ['a string', 'Paris'],
    ['a date', new Date(0)],
    ['an ObjectId', new ObjectId('65f0000000000000000000a1')],
  ])('refuses %s where an embedded document belongs', async (_what, stored) => {
    expect(await failureOf(decode({ _id: 1, home: stored }, { home: address }))).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      details: { ...at, reason: 'not-a-document', path: 'home' },
    });
  });

  it('refuses inside an embedded document and inside a list of them, naming the path', async () => {
    const homes: MongoFieldShape = { kind: 'array', nullable: false, element: address };
    const row = { _id: 1, homes: [{ city: 'Paris', tags: [] }, { city: 'Rome' }] };
    expect(await failureOf(decode(row, { homes }))).toMatchObject({
      details: { reason: 'missing-value', path: 'homes.1.tags' },
    });
    expect(await failureOf(decode({ _id: 1, homes: [null] }, { homes }))).toMatchObject({
      details: { reason: 'null-value', path: 'homes.0' },
    });
  });

  it('refuses a value that is not a member of the enum, listing the members', async () => {
    const role = { ...text, members: ['USER', 'ADMIN'] };
    expect(await decode({ role: 'ADMIN' }, { role })).toEqual({ role: 'ADMIN' });
    expect(await failureOf(decode({ _id: 1, role: 'OWNER' }, { role }))).toEqual({
      code: 'RUNTIME.DECODE_FAILED',
      message: `Failed to decode field role of the document with _id 1 in collection 'users': "OWNER" is not a value of the enum that types the field; the values are "USER" and "ADMIN". ${REPAIR}`,
      details: {
        ...at,
        reason: 'not-an-enum-member',
        path: 'role',
        codec: 'test/text@1',
        wirePreview: 'OWNER',
        allowed: ['USER', 'ADMIN'],
      },
    });
  });

  it('accepts an enum value its data type holds equal to a member', async () => {
    const amount: MongoFieldShape = {
      kind: 'leaf',
      codecId: 'test/amount@1',
      nullable: false,
      members: ['1.50'],
    };
    expect(await decode({ amount: '1.5' }, { amount })).toEqual({ amount: '1.5' });
  });

  it('shows a stored value that is not text without quotes', async () => {
    const amount: MongoFieldShape = {
      kind: 'leaf',
      codecId: 'test/amount@1',
      nullable: false,
      members: ['1.50'],
    };
    expect(await failureOf(decode({ _id: 1, amount: 2 }, { amount }))).toMatchObject({
      message: expect.stringContaining(
        ': 2 is not a value of the enum that types the field; the values are "1.50".',
      ),
      details: { reason: 'not-an-enum-member', wirePreview: '2', allowed: ['1.50'] },
    });
  });

  it('names the other models of a shared collection, and the ways to tell them apart', async () => {
    const shape: MongoResultShape = {
      kind: 'document',
      fields: { company: text },
      otherModels: ['Person', 'Robot'],
    };
    expect(await failureOf(decodeMongoRow({ _id: 1 }, shape, registry(), 'users'))).toMatchObject({
      message: `Failed to decode field company of the document with _id 1 in collection 'users': the document has no value for the field, and the field is required. Collection 'users' also stores Person, Robot, and nothing tells their documents apart, so the document may be one of those. Read this model with a filter that only its own documents match, give the models a discriminator, or store them in separate collections. If the document is of this model: ${REPAIR}`,
    });
  });

  it('advises no repair of a document that is deleted', async () => {
    const refused =
      "Failed to decode field company of the document with _id 1 in collection 'users': the document has no value for the field, and the field is required.";
    const missing = `${refused} The document is deleted, so there is nothing to repair.`;
    const mixed =
      "Collection 'users' also stores Person, and nothing tells their documents apart, so the document may be one of those. Delete documents of this model with a filter that only its own documents match, give the models a discriminator, or store them in separate collections.";
    const shape: MongoResultShape = { kind: 'document', fields: { company: text } };
    const failure = (of: MongoResultShape, deleted: 'applied' | 'in-transaction' = 'applied') =>
      failureOf(decodeMongoRow({ _id: 1 }, of, registry(), 'users', {}, { deleted }));

    expect(await failure(shape)).toMatchObject({ message: missing });
    expect(await failure({ ...shape, otherModels: ['Person'] })).toMatchObject({
      message: `${missing} ${mixed}`,
    });
    // Only the commit deletes it, which the sentence on the write says.
    expect(await failure(shape, 'in-transaction')).toMatchObject({ message: refused });
    expect(await failure({ ...shape, otherModels: ['Person'] }, 'in-transaction')).toMatchObject({
      message: `${refused} ${mixed}`,
    });
  });

  it('names the document that was read when a related document does not fit, and not the other models', async () => {
    const shape: MongoResultShape = {
      kind: 'document',
      otherModels: ['Person'],
      fields: {
        posts: {
          kind: 'array',
          nullable: false,
          element: {
            kind: 'document',
            nullable: false,
            fields: { title: text },
            relation: { name: 'posts', collection: 'articles' },
          },
        },
      },
    };
    expect(
      await failureOf(decodeMongoRow({ _id: 1, posts: [{ _id: 2 }] }, shape, registry(), 'users')),
    ).toMatchObject({
      message: `Failed to decode field posts.0.title of the document with _id 1 in collection 'users': the document has no value for the field, and the field is required. The value is in a document of collection 'articles', which the relation 'posts' refers to, not in this one. Read 'articles' itself to find it and repair it, or leave the relation out of the read.`,
      details: { ...at, path: 'posts.0.title' },
    });
  });

  it('reports one failure when several fields do not fit, and leaves none unobserved', async () => {
    const row = { _id: 1, name: 5, home: 'x' };
    expect(await failureOf(decode(row, { name: text, home: address, tags: texts }))).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
    });
  });
});

describe('decodeMongoRow fills a missing list where the shape says so', () => {
  it('reads a missing or null list as an empty one, inside embedded documents too', async () => {
    const home: MongoFieldShape = {
      kind: 'document',
      nullable: false,
      fields: { tags: filledTexts },
    };
    const homes: MongoFieldShape = { kind: 'array', nullable: false, element: home };
    expect(
      await decode(
        { b: null, home: {}, homes: [{}, { tags: null }, { tags: ['x'] }] },
        { a: filledTexts, b: filledTexts, home, homes },
      ),
    ).toEqual({
      a: [],
      b: [],
      home: { tags: [] },
      homes: [{ tags: [] }, { tags: [] }, { tags: ['x'] }],
    });
  });

  it('still refuses a null member and a value that is not a list', async () => {
    expect(await failureOf(decode({ tags: [null] }, { tags: filledTexts }))).toMatchObject({
      details: { reason: 'null-value' },
    });
    expect(await failureOf(decode({ tags: 'a' }, { tags: filledTexts }))).toMatchObject({
      details: { reason: 'not-a-list' },
    });
  });
});

describe('a shape that names a codec the runtime does not have', () => {
  const unknown: MongoFieldShape = { kind: 'leaf', codecId: 'no/such@1', nullable: true };
  const shape = documentOf({
    homes: {
      kind: 'array',
      nullable: true,
      element: { kind: 'document', nullable: false, fields: { mystery: unknown } },
    },
  });
  const refusal = {
    code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
    message:
      "No codec is registered for codecId 'no/such@1', which field homes.mystery in collection 'users' uses. Pass the extension that provides the codec to the client.",
  };

  it('is refused at any depth, before anything is read', () => {
    expect(() => assertShapeCodecs(shape, registry(), 'users')).toThrow(
      expect.objectContaining(refusal),
    );
    expect(() => assertShapeCodecs(documentOf({ name: text }), registry(), 'users')).not.toThrow();
  });

  it('never yields the stored value', async () => {
    await expect(decode({ mystery: { keep: true } }, { mystery: unknown })).rejects.toMatchObject({
      code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
    });
    const required: MongoFieldShape = { ...unknown, nullable: false };
    const list: MongoFieldShape = { kind: 'array', nullable: false, element: required };
    await expect(decode({ list: [null] }, { list })).rejects.toMatchObject({
      code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
    });
  });
});
