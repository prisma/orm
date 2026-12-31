import { type DataTypeValue, dataType, readJsonString } from '@internal/framework-components/codec';
import { type MongoCodecRegistry, mongoCodec, newMongoCodecRegistry } from '@internal/mongo-codec';
import { mongoDataType } from '@internal/mongo-contract/data-type';
import type { MongoFieldShape } from '@internal/mongo-query-ast/execution';
import { InvariantError } from '@internal/utils/invariant-error';
import type { NextAction } from '@internal/utils/structured-error';
import { structuredError } from '@internal/utils/structured-error';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { decodeMongoRow, type ReturningCommand } from '../../src/codecs/decoding';

const text = { kind: 'leaf', codecId: 'test/text@1', nullable: false } as const;
const anything = { kind: 'leaf', codecId: 'test/any@1', nullable: false } as const;
const amount = { kind: 'leaf', codecId: 'test/amount@1', nullable: false } as const;
const picky = { kind: 'leaf', codecId: 'test/picky@1', nullable: false } as const;
const listOf = (element: MongoFieldShape) => ({ kind: 'array', nullable: false, element }) as const;
const address = {
  kind: 'document',
  nullable: false,
  fields: { city: text, tags: listOf(text) },
} as const;

const own: readonly NextAction[] = [{ kind: 'edit-file', label: 'Declare the field Bson' }];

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
  codecs.register(
    mongoCodec({
      typeId: 'test/color@1',
      dataType: dataType('test/color', {
        read: (json) => {
          if (json === 'broken') throw new InvariantError('a bug in the data type');
          if (json !== 'red' && json !== 'blue')
            throw new Error(`no color: ${JSON.stringify(json)}`);
          return json;
        },
      }),
      toWire: (value: string) => value,
      fromWire: (wire: string) => wire,
      fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
    }),
  );
  codecs.register(
    mongoCodec({
      typeId: 'test/picky@1',
      dataType: dataType('test/picky', { read: (json) => json }),
      toWire: (value: string) => value,
      fromWire: (): string => {
        throw structuredError('RUNTIME.DECODE_FAILED', 'Not today.', {
          nextActions: own,
          meta: { mood: 'bad', path: 'elsewhere', documentId: '9', write: 'applied' },
        });
      },
      fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
    }),
  );
  return codecs;
}

interface Failure {
  readonly code: string;
  readonly message: string;
  readonly details: Readonly<Record<string, unknown>>;
  readonly nextActions: readonly NextAction[];
}

function decode(
  row: unknown,
  fields: Record<string, MongoFieldShape>,
  returnedBy: ReturningCommand = 'read',
) {
  return decodeMongoRow(row, { kind: 'document', fields }, registry(), 'users', {}, returnedBy);
}

async function failureOf(
  row: unknown,
  fields: Record<string, MongoFieldShape>,
  returnedBy: ReturningCommand = 'read',
): Promise<Failure> {
  return decode(row, fields, returnedBy).then(
    () => expect.unreachable('the read fails'),
    (failure: Failure) => failure,
  );
}

const labels = ({ nextActions }: Failure) => nextActions.map(({ label }) => label);

describe('decodeMongoRow refuses a value where its shape allows none such', () => {
  it.each([
    [
      'a missing value',
      {},
      text,
      'f',
      'the document has no value for the field, which is required',
    ],
    ['null', { f: null }, text, 'f', 'the document holds null for the field, which is required'],
    ['null for Json', { f: null }, anything, 'f', 'the document holds null for the field'],
    ['a missing list', {}, listOf(text), 'f', 'the document has no value for the field'],
    ['a missing embedded document', {}, address, 'f', 'the document has no value for the field'],
    ['null in a list', { f: ['a', null] }, listOf(text), 'f.1', 'the list holds null'],
    ['null in a list of a type without null', { f: [null] }, listOf(amount), 'f.0', 'the list'],
    ['null in a list of documents', { f: [null] }, listOf(address), 'f.0', 'the list holds null'],
    [
      'one value for a list',
      { f: 'a' },
      listOf(text),
      'f',
      'the document has a single value where a list belongs',
    ],
    ['a list for a document', { f: [{}] }, address, 'f', 'a list is stored where an embedded'],
    ['a string for a document', { f: 'x' }, address, 'f', 'a single value is stored where an'],
    ['a date for a document', { f: new Date(0) }, address, 'f', 'a single value is stored'],
    ['an ObjectId for a document', { f: new ObjectId() }, address, 'f', 'a single value is stored'],
    [
      'a missing value inside a list of documents',
      { f: [{ city: 'Rome', tags: [] }, { city: 'Oslo' }] },
      listOf(address),
      'f.1.tags',
      'the document has no value for the field',
    ],
  ] as const)('%s', async (_what, stored, shape, path, problem) => {
    const failure = await failureOf({ _id: 1, ...stored }, { f: shape });
    expect(failure).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringContaining(
        `Failed to decode field ${path} of the document with _id 1 in collection 'users': ${problem}`,
      ),
    });
    expect(failure.details).toEqual({ collection: 'users', documentId: '1', path });
  });

  it('reads null in a list whose type holds null', async () => {
    expect(await decode({ f: [1, null] }, { f: listOf(anything) })).toEqual({ f: [1, null] });
  });

  it('reads a missing or null list as empty where the shape says so, and still checks it', async () => {
    const filled = { ...listOf(text), whenMissing: { kind: 'empty-list' } } as const;
    const home = { kind: 'document', nullable: false, fields: { tags: filled } } as const;
    expect(
      await decode(
        { b: null, home: {}, homes: [{ tags: null }] },
        {
          a: filled,
          b: filled,
          home,
          homes: listOf(home),
        },
      ),
    ).toEqual({ a: [], b: [], home: { tags: [] }, homes: [{ tags: [] }] });
    expect(await failureOf({ a: 'x' }, { a: filled })).toMatchObject({ details: { path: 'a' } });
  });

  it('never returns the stored value of a field whose codec is not registered', async () => {
    const mystery = { kind: 'leaf', codecId: 'no/such@1', nullable: false } as const;
    await expect(decode({ mystery: 1 }, { mystery })).rejects.toThrow(
      "codec 'no/such@1' is not registered",
    );
  });

  it('settles when several fields do not fit', async () => {
    const row = { _id: 1, name: 5, home: 'x' };
    expect(await failureOf(row, { name: text, home: address, tags: listOf(text) })).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
    });
  });
});

describe('decodeMongoRow checks a field typed by an enum', () => {
  it('refuses a value that is no member, naming the members and not the value', async () => {
    const role = { ...text, members: ['USER', 'ADMIN'] };
    expect(await decode({ role: 'ADMIN' }, { role })).toEqual({ role: 'ADMIN' });
    const failure = await failureOf({ _id: 1, role: 'OWNER' }, { role });
    expect(failure.message).toBe(
      'Failed to decode field role of the document with _id 1 in collection \'users\': the stored value is not a member of the enum that types the field, whose members are "USER", "ADMIN". If other models share this collection, this may be a document of one of them, which is not damaged.',
    );
    expect(failure.details).toEqual({
      collection: 'users',
      documentId: '1',
      path: 'role',
      codec: 'test/text@1',
    });
  });

  it('refuses a value that the data type does not hold, and passes on a bug in the data type', async () => {
    const color = {
      kind: 'leaf',
      codecId: 'test/color@1',
      nullable: false,
      members: ['red'],
    } as const;
    const failure = await failureOf({ _id: 1, color: 'secret' }, { color });
    expect(failure).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      details: { collection: 'users', documentId: '1', path: 'color', codec: 'test/color@1' },
    });
    expect(failure.message).not.toContain('secret');
    expect(failure).not.toHaveProperty('cause');
    await expect(decode({ color: 'broken' }, { color })).rejects.toBeInstanceOf(InvariantError);
  });

  it('accepts a value that the data type holds equal to a member', async () => {
    const price = { ...amount, members: ['1.50'] };
    expect(await decode({ price: '1.5' }, { price })).toEqual({ price: '1.5' });
  });
});

describe('a decode failure in an included document', () => {
  const users = { kind: 'document', nullable: true, fields: { name: text }, collection: 'people' };
  const author = users as MongoFieldShape;

  it.each([
    ['to-one', { author: { _id: 2, name: 5 } }, { author }],
    [
      'to-many',
      {
        author: [
          { _id: 1, name: 'a' },
          { _id: 2, name: 5 },
        ],
      },
      { author: listOf(author) },
    ],
  ])('names that document, its collection and the path from it: %s', async (_what, row, fields) => {
    const failure = await failureOf({ _id: 1, ...row }, fields);
    expect(failure.message).toContain(
      "field name of the document with _id 2 in collection 'people'",
    );
    expect(failure.details).toMatchObject({ collection: 'people', documentId: '2', path: 'name' });
    expect(labels(failure)).toEqual([
      'Repair the field in the included document, in its own collection',
      'Leave the include out of the read',
    ]);
  });

  it('gives no documentId when that document has no _id', async () => {
    const { details } = await failureOf({ _id: 1, author: { name: 5 } }, { author });
    expect(details).toMatchObject({ collection: 'people', path: 'name' });
    expect(details).not.toHaveProperty('documentId');
  });
});

describe('what a decode failure advises', () => {
  const change = 'Change the type of the field in the schema to one that holds what is stored';
  const leaveOut =
    'Leave the field out of the result: with select on the ORM client, or with project in a pipeline';

  it('repair, another type, or leaving the field out', async () => {
    const failure = await failureOf({ _id: 1 }, { f: text });
    expect(labels(failure)).toEqual(['Repair the field in the stored document', change, leaveOut]);
    expect(failure.message).toContain('If other models share');
  });

  const leaveOutOfWrite =
    'For later writes, use the ORM client, with select to leave the field out of the returned document';

  it('the ORM client for later writes, because a write of the pipeline builder has no select', async () => {
    const failure = await failureOf({ _id: 1 }, { f: text }, 'write');
    expect(labels(failure)).toEqual([
      'Repair the field in the stored document',
      change,
      leaveOutOfWrite,
    ]);
  });

  it('a new document for a wrong _id, because MongoDB cannot change one', async () => {
    const failure = await failureOf({ _id: 1 }, { _id: text });
    expect(failure.details).toMatchObject({ path: '_id', documentId: '1' });
    expect(labels(failure)).toEqual([
      'Write a new document with the right _id in place of the stored one, because MongoDB cannot change an _id',
      change,
      leaveOut,
    ]);
    const author = { ...address, fields: { _id: text }, collection: 'people' } as MongoFieldShape;
    expect(labels(await failureOf({ _id: 'a', author: { _id: 2 } }, { author }))[0]).toContain(
      'Write a new document with the right _id',
    );
  });

  it('only the links of the codec for a wrong _id, which cannot be rewritten', async () => {
    const failure = await failureOf({ _id: 1 }, { _id: picky });
    expect(failure.message).toContain('Not today.');
    expect(labels(failure)[0]).toContain('Write a new document with the right _id');
    expect(failure.nextActions).not.toEqual(expect.arrayContaining([...own]));
  });

  it('for one document in place of a list, what helps whether it is stored or created by a pipeline', async () => {
    const homes = listOf(address);
    expect(labels(await failureOf({ _id: 1, homes: {} }, { homes }))).toEqual([
      'Store a list in the field: with what it holds now, or an empty one if it holds nothing',
      'If a pipeline writes to a key inside the list with addFields, filter out the documents without the list before that stage',
      leaveOut,
    ]);
    const others = [
      await failureOf({ _id: 1, homes: 'x' }, { homes }),
      await failureOf({ _id: 1, homes: {} }, { homes }, 'write'),
    ];
    for (const failure of others)
      expect(labels(failure)[0]).toBe('Repair the field in the stored document');
  });

  it('no repair of a document that is deleted', async () => {
    const failure = await failureOf({ _id: 1 }, { f: text }, 'delete');
    expect(labels(failure)).toEqual([change, leaveOutOfWrite]);
    expect(failure.message).not.toContain('If other models share');
  });

  it("only what the codec advises, when it does, and the codec's details give way", async () => {
    const failure = await failureOf({ f: 1 }, { f: picky });
    expect(failure.message).toContain("with codec 'test/picky@1': Not today. If other models");
    expect(failure.details).toEqual({
      mood: 'bad',
      collection: 'users',
      path: 'f',
      codec: 'test/picky@1',
      wirePreview: 'number',
    });
    expect(failure.nextActions).toEqual(own);
  });
});
