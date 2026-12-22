import type { ResultType } from '@internal/framework-components/runtime';
import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import { describe, expectTypeOf, test } from 'vitest';
import type { CodecTypes } from '../src/exports/codec-types';
import type { QueryOperationTypes } from '../src/exports/operation-types';
import pgvectorPack from '../src/exports/pack';
import pgvectorRuntime from '../src/exports/runtime';

const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pgvector: pgvectorPack },
  },
  ({ field, model, type }) => ({
    models: {
      Item: model('Item', {
        fields: {
          id: field.column(type.Int()).id(),
          embedding: field.column(type.pgvector.Vector(3)),
        },
      }).sql({ table: 'item' }),
    },
  }),
);

const db = postgres({
  contract,
  url: 'postgres://localhost/unused',
  extensions: [pgvectorRuntime],
});
const q = [1, 0, 0];

test('each entry of QueryOperationTypes is a query operation', () => {
  expectTypeOf<QueryOperationTypes<CodecTypes>>().toExtend<
    Readonly<Record<string, QueryOperationTypeEntry>>
  >();
});

describe('pgvector operations in the query builder', () => {
  test('read as the type of their result', () => {
    const plan = db.sql.public.item
      .select('l2', (f, fns) => fns.l2Distance(f.embedding, q, { precision: 'half' }))
      .select('innerProduct', (f, fns) => fns.innerProduct(f.embedding, q))
      .select('dims', (f, fns) => fns.vectorDims(f.embedding))
      .select('norm', (f, fns) => fns.vectorNorm(f.embedding))
      .select('normalized', (f, fns) => fns.l2Normalize(f.embedding))
      .select('tail', (f, fns) => fns.subvector(f.embedding, 2, 1))
      .select('bits', (f, fns) => fns.binaryQuantize(f.embedding))
      .select('mean', (f, fns) => fns.avg(f.embedding))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      l2: number;
      innerProduct: number;
      dims: number;
      norm: number;
      normalized: number[];
      tail: number[];
      bits: string;
      mean: number[] | null;
    }>();
  });

  test('refuse a precision other than half', () => {
    db.sql.public.item.select('l2', (f, fns) =>
      // @ts-expect-error only half precision is offered
      fns.l2Distance(f.embedding, q, { precision: 'single' }),
    );
  });

  test('take whole numbers for the bounds of subvector', () => {
    db.sql.public.item.select('tail', (f, fns) =>
      // @ts-expect-error start is an int4
      fns.subvector(f.embedding, '2', 1),
    );
  });
});

describe('pgvector operations in the ORM client', () => {
  test('are methods of a vector field', () => {
    db.orm.public.Item.orderBy((p) => p.embedding.l1Distance(q, { precision: 'half' }).asc());
    db.orm.public.Item.where((p) => p.embedding.vectorDims().eq(3));
  });

  test('avg and sum over a vector field read as a vector, or null over no rows', async () => {
    const result = await db.orm.public.Item.aggregate((aggregate) => ({
      mean: aggregate.avg('embedding'),
      total: aggregate.sum('embedding'),
    }));
    expectTypeOf(result).toEqualTypeOf<{ mean: number[] | null; total: number[] | null }>();
  });

  test('the nearest-neighbour method takes a maximum distance or options', () => {
    db.orm.public.Item.using.embedding_nearest(q, 0.5);
    db.orm.public.Item.using.embedding_nearest(q, {
      distance: 'innerProduct',
      maxDistance: -0.5,
      precision: 'half',
    });
    // @ts-expect-error hamming is not a distance of vector
    db.orm.public.Item.using.embedding_nearest(q, { distance: 'hamming' });
  });
});
