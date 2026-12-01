import type { ResultType } from '@internal/framework-components/runtime';
import { expectTypeOf, test } from 'vitest';
import type { RawLane } from '../../src/exports/types';
import type { ResolveRow } from '../../src/resolve';
import type { ContractColumnRef } from '../../src/types/raw-query';
import type { Contract } from '../fixtures/generated/contract';

declare const raw: RawLane<Contract>;
declare const strictTags: ContractColumnRef<'pg/text@1', false, readonly ('OPEN' | 'CLOSED')[]>;
declare const optionalTags: ContractColumnRef<'pg/text@1', true, readonly ('OPEN' | 'CLOSED')[]>;
declare const dynamicMany: boolean;

test('an explicit array codec keeps array cardinality and nullable SQL elements', () => {
  const plan = raw.sql`SELECT ARRAY['a', NULL]::text[] AS ids`
    .returnsRow({
      ids: { codecId: 'pg/text@1', codec: { codecId: 'pg/text@1', many: true as const } },
    })
    .build();
  expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{ ids: (string | null)[] }>();
  expectTypeOf<ResultType<typeof plan>>().not.toBeAny();
});

test('array column nullability is independent of element nullability', () => {
  const plan = raw.sql`SELECT NULL::int4[] AS counts`
    .returnsRow({
      counts: {
        codecId: 'pg/int4@1',
        nullable: true,
        codec: { codecId: 'pg/int4@1', many: true as const },
      },
    })
    .build();
  expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{ counts: (number | null)[] | null }>();
});

test('array result references preserve cardinality through nested raw queries', () => {
  const first = raw.sql`SELECT ARRAY[1, NULL]::int8[] AS ids`.returnsRow({
    ids: {
      codecId: 'pg/int8@1',
      nullable: true,
      codec: { codecId: 'pg/int8@1', many: true as const },
    },
  });
  const second = raw.sql`SELECT ids FROM (${first}) source`.returnsRow({ ids: first.returns.ids });
  const plan = raw.sql`SELECT ids FROM (${second}) source`
    .returnsRow({ ids: second.returns.ids })
    .build();
  expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{ ids: (bigint | null)[] | null }>();
});

test('contract column outputs preserve exact array elements without double wrapping', () => {
  const plan = raw.sql`SELECT strict_tags, optional_tags FROM source`
    .returnsRow({ strict_tags: strictTags, optional_tags: optionalTags })
    .build();
  expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
    strict_tags: readonly ('OPEN' | 'CLOSED')[];
    optional_tags: readonly ('OPEN' | 'CLOSED')[] | null;
  }>();
});

test('a dynamic codec cardinality keeps both possible decoded shapes', () => {
  const plan = raw.sql`SELECT value FROM source`
    .returnsRow({
      value: { codecId: 'pg/text@1', codec: { codecId: 'pg/text@1', many: dynamicMany } },
    })
    .build();
  expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
    value: string | (string | null)[];
  }>();
});

test('scope resolution keeps array element and column nullability separately', () => {
  type CodecTypes = { 'test/text': { output: string } };
  type Row = ResolveRow<
    {
      strict: { codecId: 'test/text'; nullable: false; many: true; elementNullable: false };
      nullable: { codecId: 'test/text'; nullable: true; many: true; elementNullable: false };
      elements: { codecId: 'test/text'; nullable: false; many: true; elementNullable: true };
      unspecified: { codecId: 'test/text'; nullable: false; many: true };
    },
    CodecTypes
  >;
  expectTypeOf<Row>().toEqualTypeOf<{
    strict: string[];
    nullable: string[] | null;
    elements: (string | null)[];
    unspecified: (string | null)[];
  }>();
});

test('scalar descriptors and scalar codec references remain scalar', () => {
  const plan = raw.sql`SELECT 'value' AS text, 1::int8 AS count, 2::int4 AS number`
    .returnsRow({
      text: 'pg/text@1',
      count: { codecId: 'pg/int8@1', codec: { codecId: 'pg/int8@1', many: false as const } },
      number: { codecId: 'pg/int4@1', nullable: true },
    })
    .build();
  expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
    text: string;
    count: bigint;
    number: number | null;
  }>();
});
