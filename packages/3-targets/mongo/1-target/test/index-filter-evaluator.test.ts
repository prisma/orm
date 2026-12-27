import {
  MongoAndExpr,
  MongoExistsExpr,
  MongoFieldFilter,
  MongoNotExpr,
} from '@internal/mongo-query-ast/control';
import { DBRef } from 'bson';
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

  it.each([
    ['with $db', { $ref: 'files', $id: 1, $db: 'fs' }],
    ['with a dot', { $ref: 'fs.files', $id: 1 }],
  ])('takes both forms of a reference the driver splits as equal, given %s', (_, owner) => {
    const index = { partialFilterExpression: { owner: new DBRef('files', 1 as never, 'fs') } };
    const same = MongoFieldFilter.eq('partialFilterExpression', { owner });

    expect([true, false].map((own) => new IndexFilterEvaluator(index, own).evaluate(same))).toEqual(
      [true, true],
    );
  });
});
