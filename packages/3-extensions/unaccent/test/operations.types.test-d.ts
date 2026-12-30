import citext from '@internal/extension-citext/runtime';
import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypesBase } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import unaccent from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract, extensions: [unaccent] });

describe('unaccent operation types', () => {
  test('the SQL query builder types unaccent as text', () => {
    const plan = db.sql.public.person
      .select((f, fns) => ({
        name: fns.unaccent(f.name),
        nickname: fns.unaccent(f.nickname),
        literal: fns.unaccent('José'),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      name: string;
      nickname: string | null;
      literal: string;
    }>();
  });

  test('ilike accepts unaccent on either side, in the ORM and the SQL query builder', () => {
    db.orm.public.Person.where((p, { fns }) =>
      fns.ilike(fns.unaccent(p.name), fns.unaccent('%José%')),
    ).where((p) => p.name.unaccent().like('Jos%'));
    db.sql.public.person
      .select('id')
      .where((f, fns) => fns.ilike(fns.unaccent(f.nickname), '%jose%'));
  });

  test('a field that is not text has no unaccent method, and fns refuses it', () => {
    db.orm.public.Person.where((p) => {
      expectTypeOf(p.id).not.toHaveProperty('unaccent');
      expectTypeOf(p.name).toHaveProperty('unaccent');
      return p.name.unaccent().eq('Jose');
    });
    db.sql.public.person.select('id').where((f, fns) =>
      // @ts-expect-error unaccent takes text
      fns.ilike(fns.unaccent(f.id), 'x'),
    );
    // @ts-expect-error unaccent takes text
    db.sql.public.person.select((_f, fns) => ({ n: fns.unaccent(42) }));
  });

  test('varchar, char and citext fields have unaccent, typed as on text', () => {
    const tags = postgres({ contract: varcharContract, extensions: [unaccent, citext] });
    tags.orm.public.Tag.where((p) => {
      expectTypeOf(p.name).toHaveProperty('unaccent');
      expectTypeOf(p.code).toHaveProperty('unaccent');
      expectTypeOf(p.label).toHaveProperty('unaccent');
      return p.label.unaccent().eq('cafe');
    });
    const plan = tags.sql.public.tag.select((f, fns) => ({ plain: fns.unaccent(f.label) })).build();
    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{ plain: string }>();
  });

  test('each entry is a query operation, and the contract accepts the record of them', () => {
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<QueryOperationTypesBase>();
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<Record<string, unknown>>();
  });
});
