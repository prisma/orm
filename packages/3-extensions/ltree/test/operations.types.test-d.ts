import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import ltree from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [ltree] });

describe('ltree types', () => {
  test('each operation is a query operation entry', () => {
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<
      Record<string, QueryOperationTypeEntry>
    >();
  });

  test('an ltree column reads as a string', async () => {
    const rows = await db.orm.public.Category.select('path', 'movedFrom').all();
    expectTypeOf(rows).toEqualTypeOf<{ path: string; movedFrom: string | null }[]>();
  });

  test('the SQL query builder types each operation', () => {
    const plan = db.sql.public.category
      .select((f, fns) => ({
        ancestor: fns.isAncestorOf(f.path, 'Top'),
        descendant: fns.isDescendantOf(f.path, f.movedFrom),
        lquery: fns.matchesLquery(f.path, '*.Science.*'),
        ltxtquery: fns.matchesLtxtquery(f.path, 'Science'),
        level: fns.nlevel(f.path),
        tail: fns.subpath(f.path, 1),
        head: fns.subpath(f.path, 0, 2),
        middle: fns.subltree(f.path, 1, 2),
        common: fns.lca(f.path, 'Top.Science', f.movedFrom),
        nullableAncestor: fns.isAncestorOf(f.movedFrom, 'Top'),
        nullableLquery: fns.matchesLquery(f.movedFrom, '*.Science.*'),
        nullableLtxtquery: fns.matchesLtxtquery(f.movedFrom, 'Science'),
        nullableLevel: fns.nlevel(f.movedFrom),
        nullableTail: fns.subpath(f.movedFrom, 1),
        nullableMiddle: fns.subltree(f.movedFrom, 1, 2),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      ancestor: boolean;
      descendant: boolean | null;
      lquery: boolean;
      ltxtquery: boolean;
      level: number;
      tail: string;
      head: string;
      middle: string;
      common: string | null;
      nullableAncestor: boolean | null;
      nullableLquery: boolean | null;
      nullableLtxtquery: boolean | null;
      nullableLevel: number | null;
      nullableTail: string | null;
      nullableMiddle: string | null;
    }>();
  });

  test('the ORM offers each operation as a method of an ltree field, and through fns', () => {
    db.orm.public.Category.where((c) => c.path.isAncestorOf('Top.Science'))
      .where((c) => c.movedFrom.isDescendantOf(c.path))
      .where((c) => c.path.matchesLquery('*.Science.*'))
      .where((c) => c.path.matchesLtxtquery('Science & !Astronomy'))
      .where((c) => c.path.nlevel().gt(1))
      .where((c, { fns }) => fns.isDescendantOf(c.path, 'Top'))
      .orderBy([(c) => c.path.nlevel().desc(), (c, { fns }) => fns.nlevel(c.path).asc()]);
  });

  test('a path compares and orders, and does not match as text', () => {
    db.orm.public.Category.where((c) => {
      expectTypeOf(c.path).toHaveProperty('lt');
      expectTypeOf(c.path).toHaveProperty('in');
      expectTypeOf(c.path).not.toHaveProperty('like');
      expectTypeOf(c.path).not.toHaveProperty('ilike');
      return c.path.gt('Top');
    });
  });

  test('lca takes one to seven further paths', () => {
    db.sql.public.category.select('common', (f, fns) =>
      fns.lca(f.path, 'A', 'A', 'A', 'A', 'A', 'A', 'A'),
    );
    db.sql.public.category.select('common', (f, fns) =>
      // @ts-expect-error PostgreSQL's lca takes eight paths at most
      fns.lca(f.path, 'A', 'A', 'A', 'A', 'A', 'A', 'A', 'A'),
    );
  });

  test('a field that is not ltree has no ltree method, and fns refuses it', () => {
    db.orm.public.Category.where((c) => {
      expectTypeOf(c.name).not.toHaveProperty('isDescendantOf');
      expectTypeOf(c.id).not.toHaveProperty('nlevel');
      expectTypeOf(c.path).toHaveProperty('isDescendantOf');
      return c.path.isDescendantOf('Top');
    });
    db.sql.public.category.select('id').where((f, fns) =>
      // @ts-expect-error ltree operations take an ltree field
      fns.isDescendantOf(f.name, 'Top'),
    );
    db.orm.public.Category.where((c) =>
      // @ts-expect-error a path is a string
      c.path.isDescendantOf(42),
    );
    db.orm.public.Category.where((c) =>
      // @ts-expect-error subpath takes an integer offset
      c.path.subpath('1').eq('Top'),
    );
    db.sql.public.category.select('id').where((f, fns) =>
      // @ts-expect-error lca takes at least one more path
      fns.lca(f.path).eq('Top'),
    );
  });
});
