import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import hstore from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [hstore] });

type Hstore = Record<string, string | null>;

describe('hstore types', () => {
  test('each operation is a query operation entry', () => {
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<
      Record<string, QueryOperationTypeEntry>
    >();
  });

  test('an hstore column reads as an object of strings and nulls', async () => {
    const rows = await db.orm.public.Product.select('attributes', 'overrides').all();
    expectTypeOf(rows).toEqualTypeOf<{ attributes: Hstore; overrides: Hstore | null }[]>();
  });

  test('the SQL query builder types each result of operands that cannot be null', () => {
    const plan = db.sql.public.product
      .select((f, fns) => ({
        value: fns.hstoreGet(f.attributes, 'colour'),
        key: fns.hstoreHasKey(f.attributes, 'colour'),
        all: fns.hstoreHasAllKeys(f.attributes, ['colour']),
        any: fns.hstoreHasAnyKeys(f.attributes, fns.hstoreKeys(f.attributes)),
        contains: fns.hstoreContains(f.attributes, { colour: null }),
        within: fns.hstoreContainedIn(f.attributes, {}),
        keys: fns.hstoreKeys(f.attributes),
        values: fns.hstoreValues(f.attributes),
        json: fns.hstoreToJsonb(f.attributes),
      }))
      .build();
    type Row = ResultType<typeof plan>;

    expectTypeOf<Omit<Row, 'json'>>().toEqualTypeOf<{
      value: string | null;
      key: boolean;
      all: boolean;
      any: boolean;
      contains: boolean;
      within: boolean;
      keys: string[];
      values: (string | null)[];
    }>();
    expectTypeOf<Row['json']>().not.toBeAny();
  });

  test('the SQL query builder types each result of an operand that can be null as nullable', () => {
    const plan = db.sql.public.product
      .select((f, fns) => ({
        key: fns.hstoreHasKey(f.overrides, 'colour'),
        nullKey: fns.hstoreHasKey(f.attributes, null),
        all: fns.hstoreHasAllKeys(f.overrides, ['colour']),
        any: fns.hstoreHasAnyKeys(f.attributes, fns.hstoreKeys(f.overrides)),
        contains: fns.hstoreContains(f.attributes, f.overrides),
        within: fns.hstoreContainedIn(f.overrides, {}),
        keys: fns.hstoreKeys(f.overrides),
        values: fns.hstoreValues(f.overrides),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      key: boolean | null;
      nullKey: boolean | null;
      all: boolean | null;
      any: boolean | null;
      contains: boolean | null;
      within: boolean | null;
      keys: string[] | null;
      values: (string | null)[] | null;
    }>();
    db.sql.public.product.select('id').where((f, fns) => {
      expectTypeOf(fns.hstoreToJsonb(f.attributes).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(fns.hstoreToJsonb(f.overrides).returnType.nullable).toEqualTypeOf<true>();
      return fns.hstoreHasKey(f.overrides, 'colour');
    });
  });

  test('the ORM offers each operation as a method of a nullable hstore field', () => {
    db.orm.public.Product.where((c) => c.overrides.hstoreHasKey('colour'))
      .where((c) => c.overrides.hstoreHasAllKeys(['colour']))
      .where((c) => c.overrides.hstoreHasAnyKeys(['colour']))
      .where((c) => c.overrides.hstoreContains(c.attributes))
      .where((c) => c.overrides.hstoreContainedIn(c.overrides))
      .where((c) => c.overrides.hstoreGet('colour').eq('red'))
      .where((c) => c.overrides.hstoreKeys().isNull())
      .where((c) => c.overrides.hstoreValues().isNull())
      .where((c) => c.overrides.hstoreToJsonb().isNull());
  });

  test('an ORM method types its result by the nullability of the field and the argument', () => {
    db.orm.public.Product.where((c) => {
      expectTypeOf(c.attributes.hstoreHasKey('colour').returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(c.overrides.hstoreHasKey('colour').returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(
        c.attributes.hstoreContains(c.overrides).returnType.nullable,
      ).toEqualTypeOf<true>();
      expectTypeOf(c.attributes.hstoreGet('colour').returnType.nullable).toEqualTypeOf<true>();
      return c.attributes.hstoreHasKey('colour');
    });
  });

  test('the ORM fns types a result by the nullability of the field', () => {
    db.orm.public.Product.where((c, { fns }) => {
      expectTypeOf(
        fns.hstoreHasKey(c.attributes, 'colour').returnType.nullable,
      ).toEqualTypeOf<false>();
      expectTypeOf(
        fns.hstoreHasKey(c.overrides, 'colour').returnType.nullable,
      ).toEqualTypeOf<true>();
      return fns.hstoreHasKey(c.overrides, 'colour');
    });
  });

  test('the ORM offers each operation as a method of an hstore field, and through fns', () => {
    db.orm.public.Product.where((c) => c.attributes.hstoreHasKey('colour'))
      .where((c) => c.overrides.hstoreHasAllKeys(['colour']))
      .where((c) => c.attributes.hstoreHasAnyKeys(['colour']))
      .where((c) => c.attributes.hstoreContains(c.overrides))
      .where((c) => c.attributes.hstoreContainedIn({ colour: 'red' }))
      .where((c) => c.attributes.hstoreGet('colour').eq('red'))
      .where((c, { fns }) => fns.eq(fns.hstoreKeys(c.attributes), ['colour']))
      .orderBy((c) => c.attributes.hstoreGet('colour').asc());
  });

  test('equality is offered; ordering and like are not', () => {
    db.orm.public.Product.where((c) => {
      expectTypeOf(c.attributes).toHaveProperty('eq');
      expectTypeOf(c.attributes).toHaveProperty('in');
      expectTypeOf(c.attributes).not.toHaveProperty('lt');
      expectTypeOf(c.attributes).not.toHaveProperty('asc');
      expectTypeOf(c.attributes).not.toHaveProperty('like');
      return c.attributes.eq({ colour: 'red' });
    });
  });

  test('a field that is not hstore has no hstore method, and operands are checked', () => {
    db.orm.public.Product.where((c) => {
      expectTypeOf(c.name).not.toHaveProperty('hstoreHasKey');
      return c.attributes.hstoreHasKey('colour');
    });
    db.sql.public.product.select('id').where((f, fns) =>
      // @ts-expect-error hstore operations take an hstore field
      fns.hstoreHasKey(f.name, 'colour'),
    );
    db.orm.public.Product.where((c) =>
      // @ts-expect-error a key is a string
      c.attributes.hstoreHasKey(1),
    );
    db.orm.public.Product.where((c) =>
      // @ts-expect-error hstoreHasAllKeys takes a list of keys
      c.attributes.hstoreHasAllKeys('colour'),
    );
    db.orm.public.Product.where((c) =>
      // @ts-expect-error hstore values are strings or null
      c.attributes.hstoreContains({ size: 1 }),
    );
  });
});
