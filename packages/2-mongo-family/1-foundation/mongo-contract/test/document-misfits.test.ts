import { Binary, Decimal128, Double, Int32, Long, ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { documentMisfitsOf } from '../src/document-misfits';
import { storedDocumentOf } from '../src/stored-document';

const _id = new ObjectId('64b7f0c2a1b2c3d4e5f60718');
const ID = { _id: { bsonType: 'objectId' } };
const STRING = { bsonType: 'string' };

function closed(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return {
    bsonType: 'object',
    required: ['_id', ...required],
    properties: { ...ID, ...properties },
    additionalProperties: false,
  };
}

function problemsOf(document: object, jsonSchema: unknown) {
  return documentMisfitsOf(storedDocumentOf({ _id, ...document }), jsonSchema).map(
    ({ problems }) => problems,
  );
}

const at = (...path: readonly string[]) => ({ path, inElement: false });
const inListAt = (...path: readonly string[]) => ({ path, inElement: true });

describe('storedDocumentOf', () => {
  it('names the BSON type of each value the driver reads with promoteValues: false', () => {
    const document = storedDocumentOf({
      _id,
      int: new Int32(1),
      long: Long.fromNumber(2),
      double: new Double(3),
      decimal: Decimal128.fromString('4'),
      text: 'x',
      flag: true,
      nothing: null,
      date: new Date(0),
      bytes: new Binary(new Uint8Array([1])),
      list: [new Int32(1)],
      object: { a: 'b' },
    });

    expect([...document].map(([name, { type }]) => [name, type])).toEqual([
      ['_id', 'objectId'],
      ['int', 'int'],
      ['long', 'long'],
      ['double', 'double'],
      ['decimal', 'decimal'],
      ['text', 'string'],
      ['flag', 'bool'],
      ['nothing', 'null'],
      ['date', 'date'],
      ['bytes', 'binData'],
      ['list', 'array'],
      ['object', 'object'],
    ]);
  });

  it('refuses a JavaScript number, which does not say how it is stored', () => {
    expect(() => storedDocumentOf({ age: 5 })).toThrow('promoteValues: false');
  });
});

describe('documentMisfitsOf', () => {
  it('finds nothing wrong with a document that fits', () => {
    expect(problemsOf({ name: 'Ada' }, closed({ name: STRING }))).toEqual([]);
  });

  it('gives each reason a document does not fit', () => {
    const schema = closed({
      plan: STRING,
      age: { bsonType: ['int', 'long'] },
      status: { bsonType: 'string', enum: ['active'] },
    });

    expect(
      problemsOf(
        { age: new Double(1.5), status: 'gone', legacy: Long.fromNumber(1), 'a.b': 'x' },
        schema,
      ),
    ).toEqual([
      [
        { ...at('a.b'), kind: 'unreadableName' },
        { ...at('plan'), kind: 'missing' },
        { ...at('age'), kind: 'type', type: 'double', allowed: ['int', 'long'] },
        { ...at('status'), kind: 'value', value: 'gone' },
        { ...at('legacy'), kind: 'undeclared' },
      ],
    ]);
  });

  it('compares a stored int with the numbers an enum lists', () => {
    const schema = closed({ rank: { bsonType: 'int', enum: [1, 2] } });

    expect([
      problemsOf({ rank: new Int32(2) }, schema),
      problemsOf({ rank: new Int32(3) }, schema),
    ]).toEqual([[], [[{ ...at('rank'), kind: 'value', value: 3 }]]]);
  });

  it('looks inside objects, lists and nullable objects, and gives a repeated reason once', () => {
    const address = {
      bsonType: 'object',
      required: ['zip'],
      properties: { zip: STRING },
      additionalProperties: false,
    };
    const schema = closed({
      home: { oneOf: [{ bsonType: 'null' }, address] },
      others: { bsonType: 'array', items: address },
      tags: { bsonType: 'array', items: STRING },
    });

    expect([
      problemsOf({ home: null, others: [], tags: [] }, schema),
      problemsOf({ home: {}, others: [{}, {}, 'x'], tags: ['a', new Int32(1)] }, schema),
      problemsOf({ home: 'x', others: [], tags: [] }, schema),
    ]).toEqual([
      [],
      [
        [
          { ...at('home', 'zip'), kind: 'missing' },
          { ...at('others', 'zip'), kind: 'missing' },
          { ...inListAt('others'), kind: 'type', type: 'string', allowed: ['object'] },
          { ...inListAt('tags'), kind: 'type', type: 'int', allowed: ['string'] },
        ],
      ],
      [[{ ...at('home'), kind: 'type', type: 'string', allowed: ['null', 'object'] }]],
    ]);
  });
});

describe('documentMisfitsOf, a collection with several kinds of document', () => {
  const user = closed({ email: STRING, plan: STRING, region: STRING, born: STRING });
  const note = closed({ text: STRING });
  const either = { bsonType: 'object', anyOf: [note, user] };

  it('reads a document as the kind that names its fields, though another has fewer problems', () => {
    expect(problemsOf({ email: 'a@b.c' }, either)).toEqual([
      ['plan', 'region', 'born'].map((field) => ({ ...at(field), kind: 'missing' })),
    ]);
  });

  it('gives one entry for each kind a document is equally near to', () => {
    const task = closed({ title: STRING });

    expect(problemsOf({}, { bsonType: 'object', anyOf: [note, task] })).toEqual([
      [{ ...at('text'), kind: 'missing' }],
      [{ ...at('title'), kind: 'missing' }],
    ]);
  });

  it('reads a document as the variant whose discriminator value it holds', () => {
    const base = { ...ID, kind: STRING };
    const variant = (value: string, own: Record<string, unknown>) => ({
      properties: { ...base, kind: { enum: [value] }, ...own },
      required: ['kind', ...Object.keys(own)],
      additionalProperties: false,
    });
    const schema = {
      bsonType: 'object',
      required: ['_id', 'kind'],
      properties: base,
      oneOf: [variant('a', { x: STRING }), variant('b', { y: STRING, z: STRING })],
    };

    expect([problemsOf({ kind: 'b', x: 'x' }, schema), problemsOf({ kind: 'c' }, schema)]).toEqual([
      [
        [
          { ...at('y'), kind: 'missing' },
          { ...at('z'), kind: 'missing' },
          { ...at('x'), kind: 'undeclared' },
        ],
      ],
      [
        [
          { ...at('x'), kind: 'missing' },
          { ...at('kind'), kind: 'value', value: 'c' },
        ],
      ],
    ]);
  });
});
