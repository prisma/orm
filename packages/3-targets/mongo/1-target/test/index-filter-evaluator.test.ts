import {
  MongoAndExpr,
  MongoExistsExpr,
  MongoFieldFilter,
  MongoNotExpr,
} from '@internal/mongo-query-ast/control';
import type { MongoValue } from '@internal/mongo-value';
import { describe, expect, it } from 'vitest';
import { IndexFilterEvaluator } from '../src/core/migrations/index-filter-evaluator';

describe('IndexFilterEvaluator', () => {
  const en = { locale: 'en', strength: 2, caseLevel: false };
  const fr = { locale: 'fr', strength: 3, caseLevel: false };
  const none = MongoExistsExpr.notExists('collation');
  const simple = MongoFieldFilter.eq('collation.locale', 'simple');

  function matches(filter: typeof none | typeof simple | MongoNotExpr, row: Row): boolean {
    const index = row.reported === undefined ? {} : { collation: row.reported };
    return new IndexFilterEvaluator(index, row.inherits).evaluate(filter);
  }

  interface Row {
    readonly reported: Record<string, unknown> | undefined;
    readonly inherits: boolean;
  }

  it.each([
    ['none, in a collection without one', undefined, true, { none: true, simple: true }],
    ['another, in a collection without one', fr, false, { none: false, simple: false }],
    ["its collection's", en, true, { none: true, simple: false }],
    ['simple, in a collection with one', undefined, false, { none: false, simple: true }],
    ['another than its collection', fr, false, { none: false, simple: false }],
  ])('answers for an index whose collation is %s', (_, reported, inherits, expected) => {
    const row = { reported, inherits };

    expect({
      none: matches(none, row),
      simple: matches(simple, row),
      notNone: matches(new MongoNotExpr(none), row),
      notSimple: matches(new MongoNotExpr(simple), row),
      own: matches(MongoExistsExpr.exists('collation'), row),
    }).toEqual({
      ...expected,
      notNone: !expected.none,
      notSimple: !expected.simple,
      own: !expected.none,
    });
  });

  it('compares the fields a check names with the collation reported, inherited or not', () => {
    const named = MongoAndExpr.of([
      MongoFieldFilter.eq('collation.locale', 'en'),
      MongoFieldFilter.eq('collation.strength', 2),
    ]);
    const evaluate = (reported: Record<string, unknown>, inherits: boolean) =>
      new IndexFilterEvaluator({ collation: reported }, inherits).evaluate(named);

    expect([evaluate(en, true), evaluate(en, false), evaluate(fr, false)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('finds a field of the collation of a simple index only where the index does not inherit it', () => {
    const locale = MongoExistsExpr.exists('collation.locale');

    expect([
      new IndexFilterEvaluator({}, false).evaluate(locale),
      new IndexFilterEvaluator({}, true).evaluate(locale),
      new IndexFilterEvaluator({ collation: en }, true).evaluate(locale),
    ]).toEqual([true, false, true]);
  });

  describe('compares a partial filter and a wildcard projection as MongoDB tells two indexes apart', () => {
    type Compared = 'partialFilterExpression' | 'wildcardProjection';

    it.each<[string, Compared, MongoValue, MongoValue, boolean]>([
      [
        'conditions in another order',
        'partialFilterExpression',
        { a: { $gt: 1 }, b: { $exists: true } },
        { b: { $exists: true }, a: { $gt: 1 } },
        true,
      ],
      [
        'operators of a condition in another order',
        'partialFilterExpression',
        { a: { $gt: 1, $lt: 9 } },
        { a: { $lt: 9, $gt: 1 } },
        true,
      ],
      [
        'conditions in another order inside $or',
        'partialFilterExpression',
        { $or: [{ a: 1, b: 2 }, { c: 3 }] },
        { $or: [{ b: 2, a: 1 }, { c: 3 }] },
        true,
      ],
      ['another value', 'partialFilterExpression', { a: { $gt: 1 } }, { a: { $gt: 2 } }, false],
      [
        'a document as the value, with its fields in another order',
        'partialFilterExpression',
        { a: { x: 1, y: 2 } },
        { a: { y: 2, x: 1 } },
        false,
      ],
      [
        'a document in $eq, with its fields in another order',
        'partialFilterExpression',
        { a: { $eq: { x: 1, y: 2 } } },
        { a: { $eq: { y: 2, x: 1 } } },
        false,
      ],
      ['fields in another order', 'wildcardProjection', { _id: 1, a: 1 }, { a: 1, _id: 1 }, true],
      ['other fields', 'wildcardProjection', { a: 1 }, { b: 1 }, false],
    ])('%s (%s)', (_, option, written, reported, same) => {
      const index = new IndexFilterEvaluator({ [option]: reported }, true);

      expect({
        eq: index.evaluate(MongoFieldFilter.eq(option, written)),
        ne: index.evaluate(new MongoNotExpr(MongoFieldFilter.eq(option, written))),
      }).toEqual({ eq: same, ne: !same });
    });

    it('compares each filter that $in lists', () => {
      const reported = { b: 2, a: { $lt: 9, $gt: 1 } };
      const index = new IndexFilterEvaluator({ partialFilterExpression: reported }, true);
      const oneOf = (...filters: MongoValue[]) =>
        index.evaluate(MongoFieldFilter.of('partialFilterExpression', '$in', filters));

      expect([
        oneOf({ c: 3 }, reported),
        oneOf({ c: 3 }, { a: { $gt: 1, $lt: 9 }, b: 2 }),
        oneOf({ c: 3 }),
      ]).toEqual([true, true, false]);
    });

    it('takes an index without the option for another one', () => {
      const filter = MongoFieldFilter.eq('partialFilterExpression', { a: 1 });

      expect(new IndexFilterEvaluator({}, true).evaluate(filter)).toBe(false);
    });

    it.each(['partialFilterExpression', 'wildcardProjection'])(
      'takes an index without %s for one that has null there, as MongoDB does',
      (field) => {
        const answers = (index: Record<string, unknown>) => {
          const evaluator = new IndexFilterEvaluator(index, true);
          return [
            MongoFieldFilter.isNull(field),
            MongoFieldFilter.neq(field, null),
            MongoFieldFilter.in(field, [null]),
          ].map((filter) => evaluator.evaluate(filter));
        };

        expect({ without: answers({}), with: answers({ [field]: { a: 1 } }) }).toEqual({
          without: [true, false, true],
          with: [false, true, false],
        });
      },
    );
  });
});
