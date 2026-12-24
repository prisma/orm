import { storedDocumentOf } from '@internal/mongo-contract';
import {
  Binary,
  BSONRegExp,
  BSONSymbol,
  Code,
  DBRef,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
} from 'bson';
import { describe, expect, it } from 'vitest';

describe('storedDocumentOf', () => {
  it('names the BSON type of each value the driver reads with promoteValues: false', () => {
    const document = storedDocumentOf({
      objectId: new ObjectId(),
      int: new Int32(1),
      long: Long.fromNumber(2),
      double: new Double(3),
      decimal: Decimal128.fromString('4'),
      string: 'x',
      bool: true,
      null: null,
      undefined: undefined,
      date: new Date(0),
      binData: new Binary(new Uint8Array([1])),
      regex: /a/,
      timestamp: new Timestamp({ t: 1, i: 1 }),
      javascript: new Code('x'),
      javascriptWithScope: new Code('x', { a: 1 }),
      symbol: new BSONSymbol('x'),
      minKey: new MinKey(),
      maxKey: new MaxKey(),
      array: [new Int32(1)],
      object: { a: 'b' },
    });

    expect([...document].filter(([name, { type }]) => name !== type)).toEqual([]);
    expect(document.size).toBe(20);
    expect(storedDocumentOf({ regex: new BSONRegExp('a') }).get('regex')?.type).toBe('regex');
  });

  it('reads a double, an int and a long JavaScript holds exactly as numbers, and keeps a larger long', () => {
    const large = Long.fromString('9007199254740993');
    const document = storedDocumentOf({
      int: new Int32(1),
      long: Long.fromNumber(2),
      double: new Double(1.5),
      largeDouble: new Double(1e300),
      large,
    });

    expect([...document.values()].map(({ value }) => value)).toEqual([1, 2, 1.5, 1e300, large]);
  });

  it('reads a DBRef as the object it is stored as', () => {
    const { type, fields } =
      storedDocumentOf({ ref: new DBRef('users', new ObjectId(), 'app', { note: 'x' }) }).get(
        'ref',
      ) ?? {};

    expect([type, [...(fields ?? [])].map(([name, field]) => [name, field.type])]).toEqual([
      'object',
      [
        ['$ref', 'string'],
        ['$id', 'objectId'],
        ['$db', 'string'],
        ['note', 'string'],
      ],
    ]);
  });

  it.each([
    ['a JavaScript number', 5, 'A JavaScript number does not say which BSON type is stored.'],
    ['a class that is no BSON value', new URL('a:b'), 'does not say which BSON type is stored.'],
  ])('refuses %s as an error of the caller', (_case, value, message) => {
    expect(() => storedDocumentOf({ value })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: expect.stringContaining(message),
      }),
    );
  });
});
