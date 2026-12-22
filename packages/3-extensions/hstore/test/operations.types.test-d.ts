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

  test('the SQL query builder types each operation', () => {
    const plan = db.sql.public.product
      .select((f, fns) => ({
        value: fns.get(f.attributes, 'colour'),
        key: fns.hasKey(f.attributes, 'colour'),
        all: fns.hasAllKeys(f.attributes, ['colour']),
        any: fns.hasAnyKeys(f.attributes, fns.keys(f.overrides)),
        contains: fns.contains(f.attributes, { colour: null }),
        within: fns.containedIn(f.attributes, f.overrides),
        keys: fns.keys(f.attributes),
        values: fns.values(f.attributes),
        json: fns.toJsonb(f.attributes),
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

  test('the ORM offers each operation as a method of an hstore field, and through fns', () => {
    db.orm.public.Product.where((c) => c.attributes.hasKey('colour'))
      .where((c) => c.overrides.hasAllKeys(['colour']))
      .where((c) => c.attributes.hasAnyKeys(['colour']))
      .where((c) => c.attributes.contains(c.overrides))
      .where((c) => c.attributes.containedIn({ colour: 'red' }))
      .where((c) => c.attributes.get('colour').eq('red'))
      .where((c, { fns }) => fns.eq(fns.keys(c.attributes), ['colour']))
      .orderBy((c) => c.attributes.get('colour').asc());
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
      expectTypeOf(c.name).not.toHaveProperty('hasKey');
      return c.attributes.hasKey('colour');
    });
    db.sql.public.product.select('id').where((f, fns) =>
      // @ts-expect-error hstore operations take an hstore field
      fns.hasKey(f.name, 'colour'),
    );
    db.orm.public.Product.where((c) =>
      // @ts-expect-error a key is a string
      c.attributes.hasKey(1),
    );
    db.orm.public.Product.where((c) =>
      // @ts-expect-error hasAllKeys takes a list of keys
      c.attributes.hasAllKeys('colour'),
    );
    db.orm.public.Product.where((c) =>
      // @ts-expect-error hstore values are strings or null
      c.attributes.contains({ size: 1 }),
    );
  });
});
