import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { TestContract } from './helpers';

declare const posts: Collection<TestContract, 'Post'>;
declare const text: Expression<{ codecId: 'pg/text@1'; nullable: false }>;
declare const int: Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
declare const nullableInt: Expression<{ codecId: 'pg/int4@1'; nullable: true }>;
declare const textList: Expression<{ codecId: 'pg/text@1'; nullable: false; many: true }>;

const matching = posts.where({ id: 1 });

describe('updateFirst in the object form', () => {
  test('takes a column of the field codec', () => {
    expectTypeOf(matching.updateFirst({ title: text, views: int })).toEqualTypeOf(
      matching.updateFirst({ title: 'Draft' }),
    );
  });

  test('refuses a column of another codec', () => {
    // @ts-expect-error views is int4, the expression is text
    matching.updateFirst({ views: text });
  });

  test('refuses a nullable expression for a non-null field', () => {
    // @ts-expect-error views is not nullable
    matching.updateFirst({ views: nullableInt });
  });

  test('refuses a list expression for a field that is not a list', () => {
    // @ts-expect-error title is not a list field
    matching.updateFirst({ title: textList });
  });
});

describe('updateAll in the object form', () => {
  test('takes a column of the field codec', () => {
    expectTypeOf(matching.updateAll({ title: text, views: int })).toEqualTypeOf(
      matching.updateAll({ title: 'Draft' }),
    );
  });

  test('refuses a column of another codec', () => {
    // @ts-expect-error views is int4, the expression is text
    matching.updateAll({ views: text });
  });

  test('refuses a nullable expression for a non-null field', () => {
    // @ts-expect-error views is not nullable
    matching.updateAll({ views: nullableInt });
  });

  test('refuses a list expression for a field that is not a list', () => {
    // @ts-expect-error title is not a list field
    matching.updateAll({ title: textList });
  });
});

describe('updateAndCount in the object form', () => {
  test('takes a column of the field codec', () => {
    expectTypeOf(matching.updateAndCount({ title: text, views: int })).toEqualTypeOf<
      Promise<number>
    >();
  });

  test('refuses a column of another codec', () => {
    // @ts-expect-error views is int4, the expression is text
    matching.updateAndCount({ views: text });
  });

  test('refuses a nullable expression for a non-null field', () => {
    // @ts-expect-error views is not nullable
    matching.updateAndCount({ views: nullableInt });
  });

  test('refuses a list expression for a field that is not a list', () => {
    // @ts-expect-error title is not a list field
    matching.updateAndCount({ title: textList });
  });
});

describe('upsert in the object form', () => {
  test('refuses an expression in the update part', () => {
    posts.upsert({
      create: { id: 1, title: 'Draft', userId: 1, views: 0 },
      // @ts-expect-error the update part of upsert takes plain values
      update: { title: text },
    });
  });
});
