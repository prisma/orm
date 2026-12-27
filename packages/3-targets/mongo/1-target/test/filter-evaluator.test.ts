import {
  MongoAndExpr,
  MongoExistsExpr,
  MongoExprFilter,
  MongoFieldFilter,
  type MongoFilterExpr,
  MongoOrExpr,
} from '@internal/mongo-query-ast/control';
import { MongoAggLiteral } from '@internal/mongo-query-ast/execution';
import { isStructuredError } from '@internal/utils/structured-error';
import { BSON, DBRef, Decimal128, Double, Long, MaxKey, MinKey, ObjectId, Timestamp } from 'bson';
import { describe, expect, it } from 'vitest';
import { FilterEvaluator, ListingFilterEvaluator } from '../src/core/migrations/filter-evaluator';

function evaluate(
  filter: Parameters<FilterEvaluator['evaluate']>[0],
  doc: Record<string, unknown>,
): boolean {
  return new FilterEvaluator().evaluate(filter, doc);
}

function comparing(field: string, op: string, value: unknown): MongoFieldFilter {
  return MongoFieldFilter.of(field, op, value as never);
}

describe('FilterEvaluator', () => {
  describe('BSON values', () => {
    it('are equal by value, and numbers by their numeric value', () => {
      const at = { $gt: new Date(1) };
      expect(evaluate(MongoFieldFilter.eq('at', at), { at: { $gt: new Date(1) } })).toBe(true);
      expect(evaluate(MongoFieldFilter.eq('at', at), { at: { $gt: new Date(2) } })).toBe(false);
      expect(evaluate(comparing('n', '$eq', new Long(5)), { n: 5 })).toBe(true);
      expect(evaluate(comparing('n', '$in', [new Decimal128('5.0')]), { n: 5 })).toBe(true);
      expect(evaluate(comparing('n', '$ne', new Long(5)), { n: 6 })).toBe(true);
    });

    it('are ordered, and numbers by their numeric value', () => {
      expect(evaluate(comparing('n', '$gt', new Long(5)), { n: 6 })).toBe(true);
      expect(evaluate(comparing('n', '$gt', new Long(5)), { n: 5 })).toBe(false);
      expect(evaluate(comparing('n', '$gte', new Long(5)), { n: 5 })).toBe(true);
      expect(evaluate(comparing('n', '$lt', 5), { n: new Decimal128('4.9') })).toBe(true);
      expect(evaluate(comparing('at', '$lte', new Date(1)), { at: new Date(1) })).toBe(true);
      expect(evaluate(comparing('at', '$lte', new Date(1)), { at: new Date(2) })).toBe(false);
      const later = new Timestamp({ t: 10, i: 0 });
      expect(evaluate(comparing('t', '$lt', later), { t: new Timestamp({ t: 2, i: 0 }) })).toBe(
        true,
      );
    });

    it.each(['$lt', '$lte', '$gt', '$gte'])(
      'match no value of another type with %s, as in MongoDB',
      (op) => {
        const filter = comparing('at', op, new Date(0));
        for (const doc of [{ at: null }, { at: [] }, {}, { at: 0 }, { at: 'a' }]) {
          expect(evaluate(filter, doc)).toBe(false);
        }
      },
    );
  });

  describe('$eq', () => {
    it('matches equal primitive string', () => {
      expect(evaluate(MongoFieldFilter.eq('name', 'alice'), { name: 'alice' })).toBe(true);
    });

    it('rejects unequal primitive string', () => {
      expect(evaluate(MongoFieldFilter.eq('name', 'alice'), { name: 'bob' })).toBe(false);
    });

    it('matches equal number', () => {
      expect(evaluate(MongoFieldFilter.eq('age', 30), { age: 30 })).toBe(true);
    });

    it('rejects unequal number', () => {
      expect(evaluate(MongoFieldFilter.eq('age', 30), { age: 25 })).toBe(false);
    });

    it('matches equal boolean', () => {
      expect(evaluate(MongoFieldFilter.eq('active', true), { active: true })).toBe(true);
    });

    it('matches null', () => {
      expect(evaluate(MongoFieldFilter.eq('value', null), { value: null })).toBe(true);
    });

    it('matches nested object with same key order', () => {
      expect(evaluate(MongoFieldFilter.eq('key', { email: 1 }), { key: { email: 1 } })).toBe(true);
    });

    it('rejects nested object with different key order', () => {
      expect(evaluate(MongoFieldFilter.eq('key', { a: 1, b: 2 }), { key: { b: 2, a: 1 } })).toBe(
        false,
      );
    });

    it('matches equal arrays', () => {
      expect(evaluate(MongoFieldFilter.eq('tags', [1, 2, 3]), { tags: [1, 2, 3] })).toBe(true);
    });

    it('rejects arrays with different order', () => {
      expect(evaluate(MongoFieldFilter.eq('tags', [1, 2, 3]), { tags: [3, 2, 1] })).toBe(false);
    });

    it('rejects arrays with different length', () => {
      expect(evaluate(MongoFieldFilter.eq('tags', [1, 2]), { tags: [1, 2, 3] })).toBe(false);
    });

    it('matches deeply nested objects', () => {
      const expected = { a: { b: { c: 1 } } };
      expect(
        evaluate(MongoFieldFilter.eq('data', expected), { data: { a: { b: { c: 1 } } } }),
      ).toBe(true);
    });

    it('rejects missing field against non-null', () => {
      expect(evaluate(MongoFieldFilter.eq('missing', 'value'), { other: 'x' })).toBe(false);
    });

    it('matches a missing field against null', () => {
      expect(evaluate(MongoFieldFilter.eq('missing', null), { other: 'x' })).toBe(true);
    });
  });

  describe('$ne', () => {
    it('returns true for unequal values', () => {
      expect(evaluate(MongoFieldFilter.neq('name', 'alice'), { name: 'bob' })).toBe(true);
    });

    it('returns false for equal values', () => {
      expect(evaluate(MongoFieldFilter.neq('name', 'alice'), { name: 'alice' })).toBe(false);
    });
  });

  describe('$gt', () => {
    it('returns true when actual > expected', () => {
      expect(evaluate(MongoFieldFilter.gt('age', 18), { age: 25 })).toBe(true);
    });

    it('returns false when actual == expected', () => {
      expect(evaluate(MongoFieldFilter.gt('age', 25), { age: 25 })).toBe(false);
    });

    it('returns false when actual < expected', () => {
      expect(evaluate(MongoFieldFilter.gt('age', 30), { age: 25 })).toBe(false);
    });

    it('returns false for type mismatch', () => {
      expect(evaluate(MongoFieldFilter.gt('age', 18), { age: '25' })).toBe(false);
    });
  });

  describe('$gte', () => {
    it('returns true when actual >= expected', () => {
      expect(evaluate(MongoFieldFilter.gte('age', 25), { age: 25 })).toBe(true);
    });

    it('returns false when actual < expected', () => {
      expect(evaluate(MongoFieldFilter.gte('age', 30), { age: 25 })).toBe(false);
    });
  });

  describe('$lt', () => {
    it('returns true when actual < expected', () => {
      expect(evaluate(MongoFieldFilter.lt('age', 30), { age: 25 })).toBe(true);
    });

    it('returns false when actual >= expected', () => {
      expect(evaluate(MongoFieldFilter.lt('age', 25), { age: 25 })).toBe(false);
    });
  });

  describe('$lte', () => {
    it('returns true when actual <= expected', () => {
      expect(evaluate(MongoFieldFilter.lte('age', 25), { age: 25 })).toBe(true);
    });

    it('returns false when actual > expected', () => {
      expect(evaluate(MongoFieldFilter.lte('age', 20), { age: 25 })).toBe(false);
    });
  });

  describe('$in', () => {
    it('returns true when value is in array', () => {
      expect(
        evaluate(MongoFieldFilter.in('status', ['active', 'pending']), { status: 'active' }),
      ).toBe(true);
    });

    it('returns false when value is not in array', () => {
      expect(
        evaluate(MongoFieldFilter.in('status', ['active', 'pending']), { status: 'deleted' }),
      ).toBe(false);
    });

    it('matches objects in array with deep equality', () => {
      expect(
        evaluate(MongoFieldFilter.in('key', [{ email: 1 }, { name: 1 }]), { key: { email: 1 } }),
      ).toBe(true);
    });

    it('rejects objects not in array', () => {
      expect(evaluate(MongoFieldFilter.in('key', [{ email: 1 }]), { key: { name: 1 } })).toBe(
        false,
      );
    });
  });

  describe('$and', () => {
    it('returns true when all conditions match', () => {
      const filter = MongoAndExpr.of([
        MongoFieldFilter.eq('key', { email: 1 }),
        MongoFieldFilter.eq('unique', true),
      ]);
      expect(evaluate(filter, { key: { email: 1 }, unique: true })).toBe(true);
    });

    it('returns false when one condition fails', () => {
      const filter = MongoAndExpr.of([
        MongoFieldFilter.eq('key', { email: 1 }),
        MongoFieldFilter.eq('unique', true),
      ]);
      expect(evaluate(filter, { key: { email: 1 }, unique: false })).toBe(false);
    });
  });

  describe('$or', () => {
    it('returns true when any condition matches', () => {
      const filter = MongoOrExpr.of([
        MongoFieldFilter.eq('name', 'alice'),
        MongoFieldFilter.eq('name', 'bob'),
      ]);
      expect(evaluate(filter, { name: 'bob' })).toBe(true);
    });

    it('returns false when no condition matches', () => {
      const filter = MongoOrExpr.of([
        MongoFieldFilter.eq('name', 'alice'),
        MongoFieldFilter.eq('name', 'bob'),
      ]);
      expect(evaluate(filter, { name: 'charlie' })).toBe(false);
    });
  });

  describe('$not', () => {
    it('inverts a matching filter', () => {
      const filter = MongoFieldFilter.eq('name', 'alice').not();
      expect(evaluate(filter, { name: 'alice' })).toBe(false);
    });

    it('inverts a non-matching filter', () => {
      const filter = MongoFieldFilter.eq('name', 'alice').not();
      expect(evaluate(filter, { name: 'bob' })).toBe(true);
    });
  });

  describe('$exists', () => {
    it('returns true when field exists and checking for existence', () => {
      expect(evaluate(MongoExistsExpr.exists('name'), { name: 'alice' })).toBe(true);
    });

    it('returns false when field missing and checking for existence', () => {
      expect(evaluate(MongoExistsExpr.exists('name'), { other: 'x' })).toBe(false);
    });

    it('returns true when field missing and checking for non-existence', () => {
      expect(evaluate(MongoExistsExpr.notExists('name'), { other: 'x' })).toBe(true);
    });

    it('returns false when field exists and checking for non-existence', () => {
      expect(evaluate(MongoExistsExpr.notExists('name'), { name: 'alice' })).toBe(false);
    });
  });

  describe('dotted field paths', () => {
    it('resolves nested object fields', () => {
      expect(
        evaluate(MongoFieldFilter.eq('options.validator', { $jsonSchema: {} }), {
          options: { validator: { $jsonSchema: {} } },
        }),
      ).toBe(true);
    });

    it('resolves deeply nested fields', () => {
      expect(evaluate(MongoFieldFilter.eq('a.b.c', 42), { a: { b: { c: 42 } } })).toBe(true);
    });

    it('returns false for broken path (missing intermediate)', () => {
      expect(evaluate(MongoFieldFilter.eq('a.b.c', 42), { a: { x: 1 } })).toBe(false);
    });

    it('returns false for broken path (null intermediate)', () => {
      expect(evaluate(MongoFieldFilter.eq('a.b.c', 42), { a: null })).toBe(false);
    });

    it('checks existence through dotted paths', () => {
      expect(evaluate(MongoExistsExpr.exists('a.b'), { a: { b: 1 } })).toBe(true);
    });

    it('checks non-existence through dotted paths', () => {
      expect(evaluate(MongoExistsExpr.notExists('a.b'), { a: { c: 1 } })).toBe(true);
    });
  });

  describe('edge cases', () => {
    it('handles empty object document', () => {
      expect(evaluate(MongoFieldFilter.eq('name', 'alice'), {})).toBe(false);
    });

    it('handles empty array value', () => {
      expect(evaluate(MongoFieldFilter.eq('tags', []), { tags: [] })).toBe(true);
    });

    it('handles empty object value', () => {
      expect(evaluate(MongoFieldFilter.eq('data', {}), { data: {} })).toBe(true);
    });

    describe('a stored BSON Undefined, which the driver reads as undefined', () => {
      const docs = [{ value: undefined }, { value: [{ part: undefined }] }];
      const paths = ['value', 'value.part'];

      it.each<readonly [op: string, value: unknown]>([
        ['$eq', null],
        ['$ne', null],
        ['$in', ['a', null]],
        ['$gte', null],
        ['$lte', null],
      ])('is not compared with null by %s', (op, value) => {
        for (const [index, doc] of docs.entries()) {
          expect(() => evaluate(comparing(paths[index] ?? '', op, value), doc)).toThrow(
            /holds the deprecated BSON type Undefined/,
          );
        }
      });

      it('exists, and equals no other value', () => {
        for (const [index, doc] of docs.entries()) {
          const path = paths[index] ?? '';
          expect(evaluate(MongoExistsExpr.exists(path), doc)).toBe(true);
          expect(evaluate(comparing(path, '$eq', 'a'), doc)).toBe(false);
          expect(evaluate(comparing(path, '$ne', 'a'), doc)).toBe(true);
          expect(evaluate(comparing(path, '$lt', 5), doc)).toBe(false);
        }
      });
    });
  });

  describe('a path that meets an array', () => {
    const view = {
      options: {
        pipeline: [
          { $match: { a: 1 } },
          { $lookup: { from: 'other', pipeline: [{ $unionWith: '_prisma_migrations' }] } },
        ],
      },
    };

    it('continues into each element, as a MongoDB query does', () => {
      expect({
        top: evaluate(MongoFieldFilter.eq('options.pipeline.$lookup.from', 'other'), view),
        nested: evaluate(
          MongoFieldFilter.eq('options.pipeline.$lookup.pipeline.$unionWith', '_prisma_migrations'),
          view,
        ),
        absent: evaluate(MongoFieldFilter.eq('options.pipeline.$lookup.from', 'missing'), view),
        exists: evaluate(MongoExistsExpr.exists('options.pipeline.$match'), view),
      }).toEqual({ top: true, nested: true, absent: false, exists: true });
    });

    it('holds $ne only when no element equals the value', () => {
      expect({
        equal: evaluate(MongoFieldFilter.of('options.pipeline.$lookup.from', '$ne', 'other'), view),
        unequal: evaluate(MongoFieldFilter.of('options.pipeline.$lookup.from', '$ne', 'x'), view),
      }).toEqual({ equal: false, unequal: true });
    });

    it('compares an array at the end of the path whole, unlike MongoDB, so a nullable type is not taken for one that cannot be null', () => {
      const nullable = { bsonType: ['string', 'null'] };
      expect({
        whole: evaluate(MongoFieldFilter.eq('bsonType', ['string', 'null']), nullable),
        element: evaluate(MongoFieldFilter.eq('bsonType', 'string'), nullable),
        elementIn: evaluate(MongoFieldFilter.of('bsonType', '$in', ['string']), nullable),
        notElement: evaluate(MongoFieldFilter.of('bsonType', '$ne', 'string'), nullable),
      }).toEqual({ whole: true, element: false, elementIn: false, notElement: true });
    });
  });

  it('finds the members of a reference, which the driver reads as a DBRef', () => {
    const owner = new DBRef('users', new ObjectId('64b000000000000000000001'));
    for (const doc of [{ owner }, { owner: [owner] }]) {
      expect(evaluate(MongoFieldFilter.eq('owner.$ref', 'users'), doc)).toBe(true);
      expect(evaluate(MongoFieldFilter.neq('owner.$ref', null), doc)).toBe(true);
      expect(evaluate(MongoFieldFilter.eq('owner.$db', null), doc)).toBe(true);
    }
  });

  describe('a stored date that JavaScript cannot represent, which the driver reads as an invalid date', () => {
    const doc = BSON.deserialize(
      BSON.serialize({ at: Timestamp.fromBits(0, 0x7fffffff) }).map((byte, index) =>
        // The type of the only element: 0x11 is a timestamp, 0x09 a date of the same 64 bits.
        index === 4 ? 0x09 : byte,
      ),
    );

    it.each(['$gt', '$gte', '$lt', '$lte'])('refuses to order it with %s', (op) => {
      expect(() => evaluate(comparing('at', op, new Date(0)), doc)).toThrow(
        `a document holds a date outside the range JavaScript can represent, so ${op} cannot compare it`,
      );
    });

    it('compares it with what is not a date, and by equality', () => {
      expect(doc['at']).toBeInstanceOf(Date);
      expect(evaluate(comparing('at', '$gt', 5), doc)).toBe(false);
      expect(evaluate(comparing('at', '$gte', null), doc)).toBe(false);
      expect(evaluate(comparing('at', '$eq', new Date(0)), doc)).toBe(false);
      expect(evaluate(comparing('at', '$ne', null), doc)).toBe(true);
    });
  });

  describe('a reference to a collection with a dot in its name, which the driver splits', () => {
    const id = new ObjectId('64b000000000000000000001');
    const refused = /to the collection "fs\.files" and one to "files" in the database "fs" alike/;

    it.each<readonly [name: string, owner: DBRef]>([
      ['stored as fs.files', new DBRef('fs.files', id)],
      ['stored as files with the database fs', new DBRef('files', id, 'fs')],
    ])('refuses its collection, its database and the whole, %s', (_name, owner) => {
      const whole = { $ref: 'fs.files', $id: id };
      for (const [filter, doc] of [
        [comparing('owner.$ref', '$eq', 'fs.files'), { owner }],
        [comparing('owner.$db', '$eq', null), { owner: [owner] }],
        [MongoExistsExpr.exists('owner.$db'), { owner }],
        [comparing('owner', '$ne', whole), { owner }],
        [comparing('owner', '$in', [whole]), { owner }],
        [comparing('a', '$eq', { owner: whole }), { a: { owner } }],
      ] as const) {
        expect(() => evaluate(filter, doc)).toThrow(refused);
      }
    });

    it.each<readonly [name: string, compared: Record<string, unknown>]>([
      ['another field beside it', { owner: { $ref: 'files', $id: id, $db: 'fs' }, b: 2 }],
      ['another id', { owner: { $ref: 'fs.files', $id: new ObjectId() } }],
      ['another collection', { owner: { $ref: 'fs.chunks', $id: id } }],
      ['no reference', {}],
    ])('tells whole values apart that differ however it is stored: %s', (_name, compared) => {
      const doc = { a: { owner: new DBRef('files', id, 'fs') } };
      expect(evaluate(comparing('a', '$eq', compared), doc)).toBe(false);
      expect(evaluate(comparing('a', '$ne', compared), doc)).toBe(true);
      expect(evaluate(comparing('a', '$in', [compared]), doc)).toBe(false);
    });

    it('refuses a whole value that is equal in one of the two forms', () => {
      const doc = { a: { owner: new DBRef('files', id, 'fs') } };
      for (const owner of [
        { $ref: 'files', $id: id, $db: 'fs' },
        { $ref: 'fs.files', $id: id },
      ]) {
        expect(() => evaluate(comparing('a', '$eq', { owner }), doc)).toThrow(refused);
      }
    });

    it.each([
      ['with $db', { $ref: 'files', $id: id, $db: 'fs' }],
      ['with a dot', { $ref: 'fs.files', $id: id }],
    ])('takes both forms as equal in a listing, given %s', (_name, owner) => {
      const info = { options: { validator: { a: 1, owner: new DBRef('files', id, 'fs') } } };
      const matches = (filter: MongoFilterExpr) =>
        new ListingFilterEvaluator().evaluate(filter, info);
      const at = 'options.validator';
      expect(matches(comparing(at, '$eq', { a: 1, owner }))).toBe(true);
      expect(matches(comparing(at, '$ne', { a: 1, owner }))).toBe(false);
      expect(matches(comparing(at, '$eq', { a: 2, owner }))).toBe(false);
      expect(matches(comparing(at, '$eq', { a: 1, owner: { ...owner, $id: 'b' } }))).toBe(false);
      expect(matches(comparing(`${at}.a`, '$eq', 1))).toBe(true);
      expect(matches(comparing(at, '$in', [{ a: 1, owner }]))).toBe(true);
      expect(matches(comparing(`${at}.owner`, '$in', ['fs', owner]))).toBe(true);
      for (const path of ['$ref', '$db']) {
        expect(() => matches(comparing(`${at}.owner.${path}`, '$eq', 'fs'))).toThrow(refused);
        expect(() => matches(comparing(`${at}.owner.${path}`, '$in', ['files']))).toThrow(refused);
        expect(() => matches(comparing(`${at}.owner.${path}`, '$in', ['fs', {}]))).toThrow(refused);
      }
    });

    it.each([
      ['with $id: null', { $id: null }],
      ['with another key that begins with $', { $id: id, $note: 'a' }],
    ])('tells the two forms apart where the driver makes no reference: %s', (_name, rest) => {
      const info = { options: { validator: { owner: { $ref: 'fs.files', ...rest } } } };
      const split = { owner: { $ref: 'files', $db: 'fs', ...rest } };
      const filter = comparing('options.validator', '$eq', split);
      expect(new ListingFilterEvaluator().evaluate(filter, info)).toBe(false);
    });

    it('compares what is not in doubt', () => {
      const doc = { owner: new DBRef('fs.files', id, undefined, { note: 'a' }) };
      expect(evaluate(comparing('owner.$id', '$eq', id), doc)).toBe(true);
      expect(evaluate(comparing('owner.note', '$eq', 'a'), doc)).toBe(true);
      expect(evaluate(comparing('owner', '$ne', null), doc)).toBe(true);
      const dotted = { owner: new DBRef('a.b.c', id, 'x') };
      expect(evaluate(comparing('owner.$ref', '$eq', 'a.b.c'), dotted)).toBe(true);
      expect(evaluate(comparing('owner.$db', '$eq', 'x'), dotted)).toBe(true);
    });
  });

  describe('null at the path a.b, as MongoDB 8 answers it', () => {
    const equal = [
      {},
      { a: null },
      { a: 4 },
      { a: {} },
      { a: { b: null } },
      { a: [{ b: 1 }, {}] },
      { a: [{ b: null }] },
      { a: [{ c: 1 }] },
    ];
    const other = [
      { a: { b: 1 } },
      { a: [] },
      { a: [4] },
      { a: [null] },
      { a: [{ b: 1 }] },
      { a: [[{ b: null }]] },
      { a: [new Date(0)] },
    ];
    const matching = (op: string, value: unknown) =>
      [...equal, ...other].filter((doc) => evaluate(comparing('a.b', op, value), doc));

    it.each([
      ['$eq', null],
      ['$in', [null]],
      ['$gte', null],
      ['$lte', null],
    ])('%s holds for a null and for a missing field', (op, value) => {
      expect(matching(op, value)).toEqual(equal);
    });

    it('$ne holds for the others', () => {
      expect(matching('$ne', null)).toEqual(other);
    });

    it.each(['$gt', '$lt'])('%s holds for none', (op) => {
      expect(matching(op, null)).toEqual([]);
    });

    it('holds for a field missing two levels down', () => {
      expect(evaluate(MongoFieldFilter.eq('a.b.c', null), { a: [{}] })).toBe(true);
    });
  });

  describe('unsupported operations', () => {
    it.each<readonly [name: string, value: unknown]>([
      ['MinKey', new MinKey()],
      ['MaxKey', new MaxKey()],
      ['a document', { a: 1 }],
      ['an array', [1]],
      ['a regular expression', /a/],
      ['NaN', Number.NaN],
      ['a Double NaN', new Double(Number.NaN)],
    ])('throws for an ordering comparison with %s', (_name, value) => {
      for (const op of ['$gt', '$gte', '$lt', '$lte']) {
        expect(() => evaluate(comparing('a', op, value), {})).toThrow(
          `Unsupported filter operator in migration check: ${op} with a value other than`,
        );
      }
      expect(() => evaluate(comparing('a', '$eq', value), {})).not.toThrow();
    });

    it('throws for MongoExprFilter', () => {
      const expr = MongoExprFilter.of(new MongoAggLiteral(1));
      expect(() => evaluate(expr, {})).toThrow(/not supported/i);
    });

    it('throws for unsupported operator', () => {
      const filter = MongoFieldFilter.of('name', '$regex', 'alice');
      expect(() => evaluate(filter, { name: 'alice' })).toThrow(/Unsupported.*\$regex/);
    });

    it('throws for $in with a regular expression, which MongoDB matches text with', () => {
      const filter = MongoFieldFilter.of('name', '$in', ['a', /^b/] as never);
      expect(() => evaluate(filter, { name: 'a' })).toThrow(
        /Unsupported.*\$in with a regular expression/,
      );
    });

    it('throws for an unsupported operator even when its path reaches no value through an array', () => {
      const filter = MongoFieldFilter.of('options.pipeline.$lookup.from', '$regex', 'x');
      expect(() => evaluate(filter, { options: { pipeline: [] } })).toThrow(/Unsupported.*\$regex/);
    });

    it('raises MIGRATION.OPERATION_UNSUPPORTED as a structured error', () => {
      const filter = MongoFieldFilter.of('name', '$regex', 'alice');
      let caught: unknown;
      try {
        evaluate(filter, { name: 'alice' });
      } catch (error) {
        caught = error;
      }
      expect(isStructuredError(caught)).toBe(true);
      expect(caught).toMatchObject({
        code: 'MIGRATION.OPERATION_UNSUPPORTED',
        fix: expect.stringContaining("put the condition in the $match of the check's query"),
        meta: { operator: '$regex' },
      });
    });
  });
});
