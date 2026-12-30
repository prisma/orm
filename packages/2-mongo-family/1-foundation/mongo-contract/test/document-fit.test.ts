import { Binary, Decimal128, Long } from 'bson';
import { describe, expect, it } from 'vitest';
import { documentFitOf } from '../src/document-fit';
import type { StoredDocument, TypedStoredValue } from '../src/stored-document';
import { parseValidator } from '../src/validator-shapes';

const ID = { _id: { bsonType: 'objectId' } };
const STRING = { bsonType: 'string' };

const number = (type: string, value: number): TypedStoredValue => ({ type, value });
const int = (value: number) => number('int', value);

function typed(value: unknown): TypedStoredValue {
  if (value === null) return { type: 'null', value };
  if (typeof value === 'string') return { type: 'string', value };
  if (Array.isArray(value)) return { type: 'array', elements: value.map(typed) };
  if (isTyped(value)) return value;
  return { type: 'object', fields: fieldsOf(Object(value)) };
}

function isTyped(value: unknown): value is TypedStoredValue {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'type') === 'string'
  );
}

function fieldsOf(document: object): StoredDocument {
  return new Map(Object.entries(document).map(([name, value]) => [name, typed(value)]));
}

function closed(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return {
    bsonType: 'object',
    required: ['_id', ...required],
    properties: { ...ID, ...properties },
    additionalProperties: false,
  };
}

function fitOf(document: object, jsonSchema: unknown) {
  const _id: TypedStoredValue = { type: 'objectId', value: 'id' };
  return documentFitOf(fieldsOf({ _id, ...document }), parseValidator(jsonSchema));
}

function problemsOf(document: object, jsonSchema: unknown) {
  const fit = fitOf(document, jsonSchema);
  return fit.kind === 'misfits' ? fit.misfits.map(({ problems }) => problems) : fit.kind;
}

const at = (...path: readonly string[]) => ({ path, inElement: false });
const inListAt = (...path: readonly string[]) => ({ path, inElement: true });

describe('documentFitOf', () => {
  it('finds nothing wrong with a document that fits', () => {
    expect(problemsOf({ name: 'Ada' }, closed({ name: STRING }))).toEqual('fits');
  });

  it('gives each reason a document does not fit', () => {
    const schema = closed({
      plan: STRING,
      age: { bsonType: ['int', 'long'] },
      status: { bsonType: 'string', enum: ['active'] },
    });

    expect(
      problemsOf({ age: number('double', 1.5), status: 'gone', legacy: 'x', 'a.b': 'x' }, schema),
    ).toEqual([
      [
        { ...at('a.b'), kind: 'unaddressableName' },
        { ...at('plan'), kind: 'missing' },
        { ...at('age'), kind: 'type', type: 'double', allowed: ['int', 'long'] },
        { ...at('status'), kind: 'value', value: 'gone' },
        { ...at('legacy'), kind: 'undeclared' },
      ],
    ]);
  });

  it('compares a stored int with the numbers an enum lists', () => {
    const schema = closed({ rank: { bsonType: 'int', enum: [1, 2] } });

    expect([problemsOf({ rank: int(2) }, schema), problemsOf({ rank: int(3) }, schema)]).toEqual([
      'fits',
      [[{ ...at('rank'), kind: 'value', value: 3 }]],
    ]);
  });

  it('compares BSON values that JSON cannot hold by what they say', () => {
    const at2026 = () => new Date('2026-01-01T00:00:00Z');
    const later = new Date('2027-01-01T00:00:00Z');
    const schema = closed({ at: { enum: [at2026()] }, size: { enum: [5] } });

    expect(
      problemsOf(
        {
          at: { type: 'date', value: at2026() },
          size: { type: 'long', value: Long.fromNumber(5) },
        },
        schema,
      ),
    ).toBe('fits');
    expect(problemsOf({ at: { type: 'date', value: later }, size: int(5) }, schema)).toEqual([
      [{ ...at('at'), kind: 'value', value: later }],
    ]);
  });

  it('compares decimals by number, and binary values by bytes and subtype', () => {
    const decimal = (text: string): TypedStoredValue => ({
      type: 'decimal',
      value: Decimal128.fromString(text),
    });
    const binary = (bytes: readonly number[], subtype = 0): TypedStoredValue => ({
      type: 'binData',
      value: new Binary(Uint8Array.from(bytes), subtype),
    });
    const schema = closed({
      price: { enum: [Decimal128.fromString('1.50')] },
      key: { enum: [new Binary(Uint8Array.from([1, 2]))] },
    });
    const wrong = (document: object) => {
      const fit = fitOf(document, schema);
      return fit.kind === 'misfits'
        ? fit.misfits.flatMap(({ problems }) => problems.map(({ path }) => path[0]))
        : fit.kind;
    };

    expect([
      wrong({ price: decimal('1.5'), key: binary([1, 2]) }),
      wrong({ price: decimal('1.51'), key: binary([1, 2]) }),
      wrong({ price: decimal('1.5'), key: binary([1, 3]) }),
      wrong({ price: decimal('1.5'), key: binary([1, 2], 4) }),
    ]).toEqual(['fits', ['price'], ['key'], ['key']]);
  });

  it('reads a document as the variant whose date it holds', () => {
    const day = (text: string) => new Date(`2026-01-0${text}T00:00:00Z`);
    const variant = (date: Date, field: string) => ({
      required: ['day', field],
      properties: { ...ID, day: { enum: [date] }, [field]: STRING },
      additionalProperties: false,
    });
    const schema = {
      bsonType: 'object',
      required: ['_id', 'day'],
      properties: { ...ID, day: { bsonType: 'date' } },
      oneOf: [variant(day('1'), 'open'), variant(day('2'), 'close')],
    };

    expect(problemsOf({ day: { type: 'date', value: day('2') } }, schema)).toEqual([
      [{ ...at('close'), kind: 'missing' }],
    ]);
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
      problemsOf({ home: {}, others: [{}, {}, 'x'], tags: ['a', int(1)] }, schema),
      problemsOf({ home: 'x', others: [], tags: [] }, schema),
    ]).toEqual([
      'fits',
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

describe('documentFitOf, a field under a name MongoDB cannot address', () => {
  it('is a problem only where the validator allows no other fields', () => {
    const open = { bsonType: 'object', required: ['_id'], properties: { ...ID, name: STRING } };

    expect([
      problemsOf({ name: 'Ada', 'a.b': 'x' }, open),
      problemsOf({ name: 'Ada', 'a.b': 'x' }, closed({ name: STRING })),
    ]).toEqual(['fits', [[{ ...at('a.b'), kind: 'unaddressableName' }]]]);
  });

  it('does not say that a document fits when a variant selects a value its model does not allow', () => {
    const variant = (kind: string) => ({
      required: ['kind'],
      properties: { ...ID, kind: { enum: [kind] } },
      additionalProperties: false,
    });
    const schema = {
      bsonType: 'object',
      required: ['_id', 'kind'],
      properties: { ...ID, kind: { bsonType: 'string', enum: ['a'] } },
      oneOf: [variant('a'), variant('b')],
    };

    expect(problemsOf({ kind: 'b' }, schema)).toBe('undecided');
  });
});

describe('documentFitOf, what it could not compare', () => {
  const nested = closed({ home: { bsonType: 'object', required: ['zip'], properties: {} } });

  it('names the places the document was not read deep enough', () => {
    const cut: TypedStoredValue = { type: 'object', value: { zip: '1' } };
    const list = closed({ homes: { bsonType: 'array', items: STRING } });

    expect([
      fitOf({ home: cut }, nested),
      fitOf({ homes: { type: 'array', value: [1] } }, list),
    ]).toEqual([
      expect.objectContaining({ kind: 'undecided', unread: [['home']] }),
      expect.objectContaining({ kind: 'undecided', unread: [['homes']] }),
    ]);
  });

  it('does not say that a document fits a validator with a rule the shapes do not hold', () => {
    const schema = closed({ code: { ...STRING, pattern: '^a' } });

    expect(fitOf({ code: 'b' }, schema)).toEqual(
      expect.objectContaining({ kind: 'undecided', unread: [] }),
    );
  });

  it('fits every document to a collection without a validator, of no kind', () => {
    expect([fitOf({ any: 'x' }, undefined), fitOf({ any: 'x' }, 'x')]).toEqual([
      { kind: 'fits', shape: undefined },
      { kind: 'undecided', shape: undefined, unread: [] },
    ]);
  });

  it('names the kind of document by the object of the validator that was given', () => {
    const validator = parseValidator(closed({ name: STRING }));

    const fit = documentFitOf(fieldsOf({ _id: { type: 'objectId' }, name: 'Ada' }), validator);

    expect(fit.kind === 'fits' && fit.shape === validator.documentShapes[0]).toBe(true);
  });

  it('compares an enum member that is an object or a list with its numbers', () => {
    const schema = closed({
      point: { bsonType: 'object', enum: [{ x: 1 }] },
      range: { bsonType: 'array', enum: [[1, 2]] },
    });

    expect([
      problemsOf({ point: { x: int(1) }, range: [int(1), number('double', 2)] }, schema),
      problemsOf({ point: { x: int(2) }, range: [int(1), int(2)] }, schema),
    ]).toEqual(['fits', [[{ ...at('point'), kind: 'value', value: { x: 2 } }]]]);
  });
});

describe('documentFitOf, a value with several branches', () => {
  it('does not accept a value whose type no branch allows', () => {
    const count = { bsonType: ['string', 'int'], anyOf: [{ bsonType: 'int' }] };

    expect(problemsOf({ count: 'x' }, closed({ count }))).toEqual([
      [{ ...at('count'), kind: 'type', type: 'string', allowed: ['int'] }],
    ]);
  });

  it('is undecided while a branch that was not read whole may accept it', () => {
    const cut: TypedStoredValue = { type: 'object', value: {} };
    const inner = { bsonType: 'object', required: ['x'] };
    const home = {
      bsonType: 'object',
      anyOf: [{ required: ['absent'] }, { properties: { a: inner, b: inner } }],
    };

    expect(fitOf({ home: { a: cut, b: cut } }, closed({ home }))).toEqual(
      expect.objectContaining({
        kind: 'undecided',
        unread: [
          ['home', 'a'],
          ['home', 'b'],
        ],
      }),
    );
  });
});

describe('documentFitOf, a oneOf of which several branches accept the document', () => {
  const undecided = expect.objectContaining({ kind: 'undecided', unread: [] });

  it('does not say that the document fits', () => {
    const variant = { properties: ID, required: ['_id'] };

    expect([
      fitOf({ name: 'x' }, closed({ name: { oneOf: [STRING, {}] } })),
      fitOf({}, { bsonType: 'object', oneOf: [variant, { ...variant, title: 'same' }] }),
    ]).toEqual([undecided, undecided]);
  });

  it('says so when one branch accepts it', () => {
    const name = { oneOf: [{ bsonType: 'null' }, STRING] };

    expect(problemsOf({ name: 'x' }, closed({ name }))).toBe('fits');
  });
});

describe('documentFitOf, a collection with several kinds of document', () => {
  const user = closed({ email: STRING, plan: STRING, region: STRING, born: STRING });
  const note = closed({ text: STRING });
  const either = { bsonType: 'object', anyOf: [note, user] };

  it('reads a document as the kind that names its fields, though another has fewer problems', () => {
    expect(problemsOf({ email: 'a@b.c' }, either)).toEqual([
      ['plan', 'region', 'born'].map((field) => ({ ...at(field), kind: 'missing' })),
    ]);
  });

  it('finds that a document fits a kind that accepts it, though it holds the discriminator value of another', () => {
    const bug = {
      bsonType: 'object',
      required: ['_id', 'kind'],
      properties: { ...ID, kind: STRING },
      oneOf: [
        {
          required: ['kind', 'severity'],
          properties: { ...ID, kind: { enum: ['bug'] }, severity: STRING },
          additionalProperties: false,
        },
      ],
    };
    const titled = closed({ kind: STRING, title: STRING });

    expect(
      problemsOf({ kind: 'bug', title: 'x' }, { bsonType: 'object', anyOf: [bug, titled] }),
    ).toBe('fits');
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
