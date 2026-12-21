import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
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
          loose: field.column(type.pgvector.Vector()),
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
const item = db.sql.public.item;

function rendered(query: { build(): Parameters<typeof db.toSql>[0] }): string {
  return db.toSql(query.build()).sql;
}

const selecting = (value: string) => `SELECT ${value} AS "value" FROM "public"."item"`;

describe('pgvector operations render through fns', () => {
  it.each([
    [
      'cosineDistance',
      item.select('value', (f, fns) => fns.cosineDistance(f.embedding, q)),
      '"item"."embedding" <=> $1::vector',
    ],
    [
      'cosineSimilarity',
      item.select('value', (f, fns) => fns.cosineSimilarity(f.embedding, q)),
      '1 - ("item"."embedding" <=> $1::vector)',
    ],
    [
      'l2Distance',
      item.select('value', (f, fns) => fns.l2Distance(f.embedding, q)),
      '"item"."embedding" <-> $1::vector',
    ],
    [
      'negativeInnerProduct',
      item.select('value', (f, fns) => fns.negativeInnerProduct(f.embedding, q)),
      '"item"."embedding" <#> $1::vector',
    ],
    [
      'innerProduct',
      item.select('value', (f, fns) => fns.innerProduct(f.embedding, q)),
      '("item"."embedding" <#> $1::vector) * -1',
    ],
    [
      'l1Distance',
      item.select('value', (f, fns) => fns.l1Distance(f.embedding, q)),
      '"item"."embedding" <+> $1::vector',
    ],
    [
      'vectorDims',
      item.select('value', (f, fns) => fns.vectorDims(f.embedding)),
      'vector_dims("item"."embedding")',
    ],
    [
      'vectorNorm',
      item.select('value', (f, fns) => fns.vectorNorm(f.embedding)),
      'vector_norm("item"."embedding")',
    ],
    [
      'l2Normalize',
      item.select('value', (f, fns) => fns.l2Normalize(f.embedding)),
      'l2_normalize("item"."embedding")',
    ],
    [
      'subvector',
      item.select('value', (f, fns) => fns.subvector(f.embedding, 2, 1)),
      'subvector("item"."embedding", $1, $2)',
    ],
    [
      'binaryQuantize',
      item.select('value', (f, fns) => fns.binaryQuantize(f.embedding)),
      'binary_quantize("item"."embedding")',
    ],
    [
      'one operation nested in another',
      item.select('value', (f, fns) => fns.l2Distance(fns.l2Normalize(f.embedding), q)),
      'l2_normalize("item"."embedding") <-> $1::vector',
    ],
  ])('%s', (_name, query, sql) => {
    expect(rendered(query)).toBe(selecting(sql));
  });

  const half = { precision: 'half' } as const;

  it.each([
    [
      'cosineDistance',
      item.select('value', (f, fns) => fns.cosineDistance(f.embedding, q, half)),
      '("item"."embedding")::halfvec(3) <=> ($1::vector)::halfvec(3)',
    ],
    [
      'cosineSimilarity',
      item.select('value', (f, fns) => fns.cosineSimilarity(f.embedding, q, half)),
      '1 - (("item"."embedding")::halfvec(3) <=> ($1::vector)::halfvec(3))',
    ],
    [
      'l2Distance',
      item.select('value', (f, fns) => fns.l2Distance(f.embedding, q, half)),
      '("item"."embedding")::halfvec(3) <-> ($1::vector)::halfvec(3)',
    ],
    [
      'negativeInnerProduct',
      item.select('value', (f, fns) => fns.negativeInnerProduct(f.embedding, q, half)),
      '("item"."embedding")::halfvec(3) <#> ($1::vector)::halfvec(3)',
    ],
    [
      'innerProduct',
      item.select('value', (f, fns) => fns.innerProduct(f.embedding, q, half)),
      '(("item"."embedding")::halfvec(3) <#> ($1::vector)::halfvec(3)) * -1',
    ],
    [
      'l1Distance',
      item.select('value', (f, fns) => fns.l1Distance(f.embedding, q, half)),
      '("item"."embedding")::halfvec(3) <+> ($1::vector)::halfvec(3)',
    ],
    [
      'a column declared without a dimension',
      item.select('value', (f, fns) => fns.l2Distance(f.loose, q, half)),
      '("item"."loose")::halfvec <-> ($1::vector)::halfvec',
    ],
  ])('%s at half precision', (_name, query, sql) => {
    expect(rendered(query)).toBe(selecting(sql));
  });

  it('refuses a precision it does not know', () => {
    expect(() =>
      item.select('value', (f, fns) =>
        fns.l2Distance(f.embedding, q, { precision: 'single' as unknown as 'half' }),
      ),
    ).toThrow(/l2Distance: the precision "single" is not one pgvector knows/);
  });
});

describe('pgvector operations render as ORM field methods', () => {
  function ordered(order: Parameters<typeof db.orm.public.Item.orderBy>[0]): string {
    return db.toSql(db.orm.public.Item.orderBy(order).select('id').prepared.all().plan).sql;
  }

  it('l2Distance', () => {
    expect(ordered((p) => p.embedding.l2Distance(q).asc())).toContain(
      'ORDER BY "item"."embedding" <-> $1::vector ASC',
    );
  });

  it('innerProduct at half precision', () => {
    expect(ordered((p) => p.embedding.innerProduct(q, { precision: 'half' }).desc())).toContain(
      'ORDER BY (("item"."embedding")::halfvec(3) <#> ($1::vector)::halfvec(3)) * -1 DESC',
    );
  });

  it('vectorNorm in a where callback', () => {
    const sql = db.toSql(
      db.orm.public.Item.where((p) => p.embedding.vectorNorm().gt(1))
        .select('id')
        .prepared.all().plan,
    ).sql;
    expect(sql).toContain('WHERE (vector_norm("item"."embedding")) > $1');
  });
});

describe('the nearest-neighbour method renders the distance it is given', () => {
  function nearest(...args: Parameters<typeof db.orm.public.Item.using.embedding_nearest>): {
    readonly sql: string;
    readonly params: readonly unknown[];
  } {
    const plan = db.orm.public.Item.using
      .embedding_nearest(...args)
      .select('id')
      .prepared.all().plan;
    return db.toSql(plan);
  }

  it('orders by cosine distance by default, as before', () => {
    expect(nearest(q).sql).toContain('ORDER BY "item"."embedding" <=> $1::vector ASC');
    expect(nearest(q, 0.5).sql).toContain('WHERE ("item"."embedding" <=> $1::vector) < $2');
  });

  it.each([
    ['cosine', '<=>'],
    ['l2', '<->'],
    ['innerProduct', '<#>'],
    ['l1', '<+>'],
  ] as const)('orders by the %s distance', (distance, operator) => {
    expect(nearest(q, { distance }).sql).toContain(
      `ORDER BY "item"."embedding" ${operator} $1::vector ASC`,
    );
  });

  it('keeps the rows within maxDistance of the chosen distance', () => {
    expect(nearest(q, { distance: 'l2', maxDistance: 2 })).toMatchObject({
      sql: expect.stringContaining('WHERE ("item"."embedding" <-> $1::vector) < $2'),
      params: [expect.anything(), 2],
    });
  });

  it('compares at half precision', () => {
    expect(nearest(q, { distance: 'l1', precision: 'half' }).sql).toContain(
      'ORDER BY ("item"."embedding")::halfvec(3) <+> ($1::vector)::halfvec(3) ASC',
    );
  });

  it('refuses a distance it does not know', () => {
    expect(() => nearest(q, { distance: 'hamming' as unknown as 'l2' })).toThrow(
      /embedding_nearest: the distance "hamming" is not one of "cosine", "l2", "innerProduct" or "l1"/,
    );
  });

  it('refuses maxDistance given as undefined, so the filter is not dropped', () => {
    expect(() => nearest(q, { maxDistance: undefined as unknown as number })).toThrow(
      /embedding_nearest: maxDistance is undefined/,
    );
  });
});
