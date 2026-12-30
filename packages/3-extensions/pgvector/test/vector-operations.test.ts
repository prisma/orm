import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { ParamRef } from '@internal/sql-relational-core/ast';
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
      '(("item"."embedding") <=> ($1::vector))',
    ],
    [
      'cosineSimilarity',
      item.select('value', (f, fns) => fns.cosineSimilarity(f.embedding, q)),
      '(1 - (("item"."embedding") <=> ($1::vector)))',
    ],
    [
      'l2Distance',
      item.select('value', (f, fns) => fns.l2Distance(f.embedding, q)),
      '(("item"."embedding") <-> ($1::vector))',
    ],
    [
      'negativeInnerProduct',
      item.select('value', (f, fns) => fns.negativeInnerProduct(f.embedding, q)),
      '(("item"."embedding") <#> ($1::vector))',
    ],
    [
      'innerProduct',
      item.select('value', (f, fns) => fns.innerProduct(f.embedding, q)),
      '((("item"."embedding") <#> ($1::vector)) * -1)',
    ],
    [
      'l1Distance',
      item.select('value', (f, fns) => fns.l1Distance(f.embedding, q)),
      '(("item"."embedding") <+> ($1::vector))',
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
      'vectorDims of a plain array',
      item.select('value', (_f, fns) => fns.vectorDims([1, 2, 3])),
      'vector_dims($1::vector)',
    ],
    [
      'l2Distance from a plain array',
      item.select('value', (f, fns) => fns.l2Distance(q, f.embedding)),
      '(($1::vector) <-> ("item"."embedding"))',
    ],
    [
      'one operation nested in another',
      item.select('value', (f, fns) => fns.l2Distance(fns.l2Normalize(f.embedding), q)),
      '((l2_normalize("item"."embedding")) <-> ($1::vector))',
    ],
  ])('%s', (_name, query, sql) => {
    expect(rendered(query)).toBe(selecting(sql));
  });

  const half = { precision: 'half' } as const;

  it.each([
    [
      'cosineDistance',
      item.select('value', (f, fns) => fns.cosineDistance(f.embedding, q, half)),
      '(("item"."embedding")::halfvec(3) <=> ($1::vector)::halfvec(3))',
    ],
    [
      'cosineSimilarity',
      item.select('value', (f, fns) => fns.cosineSimilarity(f.embedding, q, half)),
      '(1 - (("item"."embedding")::halfvec(3) <=> ($1::vector)::halfvec(3)))',
    ],
    [
      'l2Distance',
      item.select('value', (f, fns) => fns.l2Distance(f.embedding, q, half)),
      '(("item"."embedding")::halfvec(3) <-> ($1::vector)::halfvec(3))',
    ],
    [
      'negativeInnerProduct',
      item.select('value', (f, fns) => fns.negativeInnerProduct(f.embedding, q, half)),
      '(("item"."embedding")::halfvec(3) <#> ($1::vector)::halfvec(3))',
    ],
    [
      'innerProduct',
      item.select('value', (f, fns) => fns.innerProduct(f.embedding, q, half)),
      '((("item"."embedding")::halfvec(3) <#> ($1::vector)::halfvec(3)) * -1)',
    ],
    [
      'l1Distance',
      item.select('value', (f, fns) => fns.l1Distance(f.embedding, q, half)),
      '(("item"."embedding")::halfvec(3) <+> ($1::vector)::halfvec(3))',
    ],
    [
      'a column declared without a dimension',
      item.select('value', (f, fns) => fns.l2Distance(f.loose, q, half)),
      '(("item"."loose")::halfvec <-> ($1::vector)::halfvec)',
    ],
    [
      'a normalized vector, which keeps the dimension',
      item.select('value', (f, fns) => fns.l2Distance(fns.l2Normalize(f.embedding), q, half)),
      '((l2_normalize("item"."embedding"))::halfvec(3) <-> ($1::vector)::halfvec(3))',
    ],
    [
      'a subvector, whose dimension is not known',
      item.select('value', (f, fns) =>
        fns.l2Distance(fns.subvector(f.embedding, 1, 2), [1, 0], half),
      ),
      '((subvector("item"."embedding", $1, $2))::halfvec <-> ($3::vector)::halfvec)',
    ],
  ])('%s at half precision', (_name, query, sql) => {
    expect(rendered(query)).toBe(selecting(sql));
  });

  it('orders by an operation', () => {
    const query = item
      .select('id')
      .select('distance', (f, fns) => fns.l2Distance(f.embedding, q))
      .orderBy((f, fns) => fns.l2Distance(f.embedding, q), { direction: 'asc' })
      .limit(10);
    expect(rendered(query)).toBe(
      'SELECT "id" AS "id", (("item"."embedding") <-> ($1::vector)) AS "distance" FROM "public"."item" ORDER BY (("item"."embedding") <-> ($2::vector)) ASC LIMIT 10',
    );
  });

  it('refuses a precision it does not know', () => {
    expect(() =>
      item.select('value', (f, fns) =>
        fns.l2Distance(f.embedding, q, { precision: 'single' as unknown as 'half' }),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.ARGUMENT_INVALID',
        message:
          'l2Distance: the precision "single" is not one pgvector knows. Pass { precision: \'half\' }, or leave the option out.',
        meta: { helper: 'l2Distance', argument: 'options', received: 'single' },
      }),
    );
  });
});

describe('pgvector operations in the ORM client', () => {
  const items = db.orm.public.Item;

  function rendered(collection: {
    select(field: 'id'): { prepared: { all(): { plan: Parameters<typeof db.toSql>[0] } } };
  }): string {
    return db.toSql(collection.select('id').prepared.all().plan).sql;
  }

  it.each([
    [
      'cosineDistance',
      items.orderBy((p) => p.embedding.cosineDistance(q).asc()),
      'ORDER BY (("item"."embedding") <=> ($1::vector)) ASC',
    ],
    [
      'cosineSimilarity',
      items.orderBy((p) => p.embedding.cosineSimilarity(q).desc()),
      'ORDER BY (1 - (("item"."embedding") <=> ($1::vector))) DESC',
    ],
    [
      'l2Distance',
      items.orderBy((p) => p.embedding.l2Distance(q).asc()),
      'ORDER BY (("item"."embedding") <-> ($1::vector)) ASC',
    ],
    [
      'negativeInnerProduct',
      items.orderBy((p) => p.embedding.negativeInnerProduct(q).asc()),
      'ORDER BY (("item"."embedding") <#> ($1::vector)) ASC',
    ],
    [
      'innerProduct',
      items.orderBy((p) => p.embedding.innerProduct(q).desc()),
      'ORDER BY ((("item"."embedding") <#> ($1::vector)) * -1) DESC',
    ],
    [
      'innerProduct at half precision',
      items.orderBy((p) => p.embedding.innerProduct(q, { precision: 'half' }).desc()),
      'ORDER BY ((("item"."embedding")::halfvec(3) <#> ($1::vector)::halfvec(3)) * -1) DESC',
    ],
    [
      'l1Distance',
      items.orderBy((p) => p.embedding.l1Distance(q).asc()),
      'ORDER BY (("item"."embedding") <+> ($1::vector)) ASC',
    ],
    [
      'vectorDims',
      items.where((p) => p.embedding.vectorDims().eq(3)),
      'WHERE (vector_dims("item"."embedding")) = $1',
    ],
    [
      'vectorNorm',
      items.where((p) => p.embedding.vectorNorm().gt(1)),
      'WHERE (vector_norm("item"."embedding")) > $1',
    ],
    [
      'binaryQuantize',
      items.where((p) => p.embedding.binaryQuantize().eq('110')),
      'WHERE (binary_quantize("item"."embedding")) = $1',
    ],
    [
      'l2Normalize, through the fns of a callback',
      items.where((p, { fns }) => fns.lt(fns.l2Distance(fns.l2Normalize(p.embedding), q), 1)),
      'WHERE (((l2_normalize("item"."embedding")) <-> ($1::vector))) < $2',
    ],
    [
      'subvector, through the fns of a callback',
      items.orderBy((p, { fns }) => fns.l2Distance(fns.subvector(p.embedding, 1, 2), [1, 0]).asc()),
      'ORDER BY ((subvector("item"."embedding", $1, $2)) <-> ($3::vector)) ASC',
    ],
  ])('%s', (_name, collection, sql) => {
    expect(rendered(collection)).toContain(sql);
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
    expect(nearest(q).sql).toContain('ORDER BY (("item"."embedding") <=> ($1::vector)) ASC');
    expect(nearest(q, 0.5).sql).toContain('WHERE ((("item"."embedding") <=> ($1::vector))) < $2');
  });

  it.each([
    ['cosine', '<=>'],
    ['l2', '<->'],
    ['innerProduct', '<#>'],
    ['l1', '<+>'],
  ] as const)('orders by the %s distance', (distance, operator) => {
    expect(nearest(q, { distance }).sql).toContain(
      `ORDER BY (("item"."embedding") ${operator} ($1::vector)) ASC`,
    );
  });

  it('keeps the rows within maxDistance of the chosen distance', () => {
    expect(nearest(q, { distance: 'l2', maxDistance: 2 })).toMatchObject({
      sql: expect.stringContaining('WHERE ((("item"."embedding") <-> ($1::vector))) < $2'),
      params: [expect.anything(), 2],
    });
  });

  it('compares at half precision', () => {
    expect(nearest(q, { distance: 'l1', precision: 'half' }).sql).toContain(
      'ORDER BY (("item"."embedding")::halfvec(3) <+> ($1::vector)::halfvec(3)) ASC',
    );
  });

  it('refuses a distance it does not know', () => {
    expect(() => nearest(q, { distance: 'hamming' as unknown as 'l2' })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'Cannot call embedding_nearest on Item: the distance "hamming" is not one of "cosine", "l2", "innerProduct" or "l1"',
        meta: {
          model: 'Item',
          method: 'embedding_nearest',
          argument: 1,
          field: 'distance',
          problem: 'option-invalid',
          received: 'hamming',
        },
      }),
    );
  });

  it('refuses a precision it does not know', () => {
    expect(() => nearest(q, { precision: 'single' as unknown as 'half' })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot call embedding_nearest on Item: the precision "single" is not "half"',
        meta: {
          model: 'Item',
          method: 'embedding_nearest',
          argument: 1,
          field: 'precision',
          problem: 'option-invalid',
          received: 'single',
        },
      }),
    );
  });

  it.each([
    ['NaN', Number.NaN, Number.NaN, 'NaN', {}],
    [
      'NaN in the options',
      { maxDistance: Number.NaN },
      Number.NaN,
      'NaN',
      { field: 'maxDistance' },
    ],
    ['a string in the options', { maxDistance: '0.5' }, '0.5', '"0.5"', { field: 'maxDistance' }],
  ])('refuses a maxDistance that is %s', (_name, argument, received, shown, field) => {
    expect(() => nearest(q, argument as unknown as number)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `Cannot call embedding_nearest on Item: maxDistance ${shown} is not a number`,
        meta: {
          model: 'Item',
          method: 'embedding_nearest',
          argument: 1,
          ...field,
          problem: 'option-invalid',
          received,
        },
      }),
    );
  });

  it.each([
    ['as the second argument', -0.5, {}],
    ['for the l2 distance', { distance: 'l2', maxDistance: -0.5 }, { field: 'maxDistance' }],
  ] as const)('refuses a negative maxDistance %s', (_name, argument, field) => {
    expect(() => nearest(q, argument)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'Cannot call embedding_nearest on Item: maxDistance -0.5 is negative, and no distance is',
        meta: {
          model: 'Item',
          method: 'embedding_nearest',
          argument: 1,
          ...field,
          problem: 'option-invalid',
          received: -0.5,
        },
      }),
    );
  });

  it('accepts a negative maxDistance for innerProduct, which bounds the negative inner product', () => {
    expect(nearest(q, { distance: 'innerProduct', maxDistance: -0.8 })).toMatchObject({
      sql: expect.stringContaining('WHERE ((("item"."embedding") <#> ($1::vector))) < $2'),
      params: [expect.anything(), -0.8],
    });
  });

  it.each([
    ['a bigint distance', { distance: 1n }, 'distance', 'the distance 1 is not one of'],
    [
      'an object precision',
      { precision: Object.create(null) },
      'precision',
      'the precision an object is not',
    ],
  ])('refuses %s with the structured error', (_name, options, field, message) => {
    expect(() => nearest(q, options as unknown as number)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining(message),
        meta: expect.objectContaining({ field, problem: 'option-invalid' }),
      }),
    );
  });

  it('accepts Infinity as a maxDistance, as before', () => {
    expect(nearest(q, Number.POSITIVE_INFINITY)).toMatchObject({
      sql: expect.stringContaining('WHERE ((("item"."embedding") <=> ($1::vector))) < $2'),
      params: [expect.anything(), Number.POSITIVE_INFINITY],
    });
  });

  it('refuses a second argument that is neither a number nor an options object', () => {
    expect(() => nearest(q, '0.5' as unknown as number)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'Cannot call embedding_nearest on Item: the second argument "0.5" is neither a number nor an options object',
        meta: {
          model: 'Item',
          method: 'embedding_nearest',
          argument: 1,
          problem: 'option-invalid',
          received: '0.5',
        },
      }),
    );
  });

  it('refuses maxDistance given as undefined, so the filter is not dropped', () => {
    expect(() => nearest(q, { maxDistance: undefined as unknown as number })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot call embedding_nearest on Item: option maxDistance is undefined',
        meta: {
          model: 'Item',
          method: 'embedding_nearest',
          argument: 1,
          field: 'maxDistance',
          problem: 'undefined-argument',
        },
      }),
    );
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    cosineDistance: 2,
    cosineSimilarity: 2,
    l2Distance: 2,
    negativeInnerProduct: 2,
    innerProduct: 2,
    l1Distance: 2,
    vectorDims: 1,
    vectorNorm: 1,
    l2Normalize: 1,
    subvector: 3,
    binaryQuantize: 1,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/vector@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/vector@1' } }),
  });

  it('covers every operation of the package', () => {
    expect(Object.keys(pgvectorRuntime.queryOperations?.() ?? {}).sort()).toEqual(
      Object.keys(operandCounts).sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    const impl = pgvectorRuntime.queryOperations?.()[name]?.impl;
    if (impl === undefined) return expect.unreachable(`${name} is not registered`);
    const resultNullable = (nullableIndex: number) =>
      Reflect.apply(
        impl,
        undefined,
        Array.from({ length: count }, (_, index) => operand(index === nullableIndex)),
      ).returnType.nullable;

    expect({
      noneNullable: resultNullable(-1),
      eachNullable: Array.from({ length: count }, (_, index) => resultNullable(index)),
    }).toEqual({ noneNullable: false, eachNullable: Array(count).fill(true) });
  });
});
