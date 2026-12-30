/**
 * pgvector's distances, functions, aggregates and nearest-neighbour search against PGlite with
 * `vector`: their results, and the HNSW index of each distance's operator class serving the search.
 */

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pgvectorPack from '../src/exports/pack';
import pgvectorRuntime from '../src/exports/runtime';
import {
  type ControlDriver,
  connectToEmptyDatabase,
  indexesUsedWithoutSeqScan,
  migrations,
} from './helpers/vector-database';

const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pgvector: pgvectorPack },
  },
  ({ field, model, type }) => ({
    entities: [extension('vector')],
    models: {
      Item: model('Item', {
        fields: {
          id: field.column(type.Int()).id(),
          embedding: field.column(type.pgvector.Vector(3)),
        },
      }).sql(({ constraints }) => ({
        table: 'item',
        indexes: [
          constraints.index({
            expression: sql`"embedding" vector_cosine_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_cosine',
          }),
          constraints.index({
            expression: sql`"embedding" vector_l2_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_l2',
          }),
          constraints.index({
            expression: sql`"embedding" vector_ip_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_ip',
          }),
          constraints.index({
            expression: sql`"embedding" vector_l1_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_l1',
          }),
          constraints.index({
            expression: sql`("embedding"::halfvec(3)) halfvec_cosine_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_half_cosine',
          }),
          constraints.index({
            expression: sql`("embedding"::halfvec(3)) halfvec_l2_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_half_l2',
          }),
          constraints.index({
            expression: sql`("embedding"::halfvec(3)) halfvec_ip_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_half_ip',
          }),
          constraints.index({
            expression: sql`("embedding"::halfvec(3)) halfvec_l1_ops`,
            type: 'hnsw',
            options: { m: 16 },
            name: 'item_half_l1',
          }),
        ],
      })),
    },
  }),
);

const q = [1, 1, 0];

describe('pgvector operations against PGlite', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: ControlDriver | undefined;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    if (database) await database.close();
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    driver = await connectToEmptyDatabase(database.connectionString);
    await migrations(driver).applyOrThrow(contract);
    db = postgres({ contract, url: database.connectionString, extensions: [pgvectorRuntime] });
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await db?.close();
    if (driver) {
      await driver.close();
      driver = undefined;
    }
  }, timeouts.spinUpPpgDev);

  async function insert(rows: ReadonlyArray<readonly [number, readonly number[]]>) {
    for (const [id, embedding] of rows) {
      await driver!.query('INSERT INTO item (id, embedding) VALUES ($1, $2::vector)', [
        id,
        JSON.stringify(embedding),
      ]);
    }
  }

  it('creates the half-precision expression indexes, and plans nothing more', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const { rows } = await driver!.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'item_half_cosine_%'",
    );

    expect({
      indexes: rows.map((row) => row.indexdef),
      replanned: await migrations(driver!).operationIds(contract),
    }).toEqual({
      indexes: [
        expect.stringMatching(
          /USING hnsw \(\(\(embedding\)::halfvec\(3\)\) halfvec_cosine_ops\) WITH \(m='16'\)$/,
        ),
      ],
      replanned: [],
    });
  });

  it('computes each distance, at full and at half precision', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await insert([[1, [3, 4, 0]]]);
    const half = { precision: 'half' } as const;

    const row = await db
      .query(
        db.sql.public.item
          .select('cosine', (f, fns) => fns.cosineDistance(f.embedding, q))
          .select('similarity', (f, fns) => fns.cosineSimilarity(f.embedding, q))
          .select('l2', (f, fns) => fns.l2Distance(f.embedding, q))
          .select('negativeInnerProduct', (f, fns) => fns.negativeInnerProduct(f.embedding, q))
          .select('innerProduct', (f, fns) => fns.innerProduct(f.embedding, q))
          .select('l1', (f, fns) => fns.l1Distance(f.embedding, q))
          .select('halfCosine', (f, fns) => fns.cosineDistance(f.embedding, q, half))
          .select('halfL2', (f, fns) => fns.l2Distance(f.embedding, q, half))
          .select('halfInnerProduct', (f, fns) => fns.innerProduct(f.embedding, q, half))
          .select('halfL1', (f, fns) => fns.l1Distance(f.embedding, q, half))
          .build(),
      )
      .firstOrThrow();

    const cosine = 1 - 7 / (5 * Math.SQRT2);
    expect(row).toEqual({
      cosine: expect.closeTo(cosine, 10),
      similarity: expect.closeTo(1 - cosine, 10),
      l2: expect.closeTo(Math.sqrt(4 + 9), 10),
      negativeInnerProduct: -7,
      innerProduct: 7,
      l1: 5,
      halfCosine: expect.closeTo(cosine, 3),
      halfL2: expect.closeTo(Math.sqrt(13), 3),
      halfInnerProduct: 7,
      halfL1: 5,
    });
  });

  it('keeps an expression operand together on either side of each distance, at full and at half precision', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await insert([[1, [3, 4, 0]]]);
    const half = { precision: 'half' } as const;

    const query = db.sql.public.item.select((f, fns) => {
      const rotated =
        fns.raw`subvector(${f.embedding}, 2, 2) || subvector(${f.embedding}, 1, 1)`.returns(
          'pg/vector@1',
        );
      return {
        cosineRight: fns.cosineDistance(f.embedding, rotated),
        cosineLeft: fns.cosineDistance(rotated, f.embedding),
        similarityRight: fns.cosineSimilarity(f.embedding, rotated),
        similarityLeft: fns.cosineSimilarity(rotated, f.embedding),
        l2Right: fns.l2Distance(f.embedding, rotated),
        l2Left: fns.l2Distance(rotated, f.embedding),
        negativeInnerProductRight: fns.negativeInnerProduct(f.embedding, rotated),
        negativeInnerProductLeft: fns.negativeInnerProduct(rotated, f.embedding),
        innerProductRight: fns.innerProduct(f.embedding, rotated),
        innerProductLeft: fns.innerProduct(rotated, f.embedding),
        l1Right: fns.l1Distance(f.embedding, rotated),
        l1Left: fns.l1Distance(rotated, f.embedding),
        halfRight: fns.l1Distance(f.embedding, rotated, half),
        halfLeft: fns.l1Distance(rotated, f.embedding, half),
      };
    });

    expect(await db.query(query.build()).firstOrThrow()).toEqual({
      cosineRight: expect.closeTo(1 - 12 / 25, 10),
      cosineLeft: expect.closeTo(1 - 12 / 25, 10),
      similarityRight: expect.closeTo(12 / 25, 10),
      similarityLeft: expect.closeTo(12 / 25, 10),
      l2Right: expect.closeTo(Math.sqrt(26), 10),
      l2Left: expect.closeTo(Math.sqrt(26), 10),
      negativeInnerProductRight: -12,
      negativeInnerProductLeft: -12,
      innerProductRight: 12,
      innerProductLeft: 12,
      l1Right: 8,
      l1Left: 8,
      halfRight: 8,
      halfLeft: 8,
    });
  });

  it('keeps a distance together when it is interpolated into raw SQL', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await insert([[1, [3, 4, 0]]]);
    const half = { precision: 'half' } as const;

    const query = db.sql.public.item.select((f, fns) => ({
      l1: fns.raw`${fns.l1Distance(f.embedding, q)} * 2`.returns('pg/float8@1'),
      halfL1: fns.raw`${fns.l1Distance(f.embedding, q, half)} * 2`.returns('pg/float8@1'),
      similarity: fns.raw`${fns.cosineSimilarity(f.embedding, q)} * 2`.returns('pg/float8@1'),
      innerProduct: fns.raw`100 / ${fns.innerProduct(f.embedding, [2, 1, 0])}`.returns(
        'pg/float8@1',
      ),
    }));

    expect(await db.query(query.build()).firstOrThrow()).toEqual({
      l1: 10,
      halfL1: 10,
      similarity: expect.closeTo((2 * 7) / (5 * Math.SQRT2), 10),
      innerProduct: 10,
    });
  });

  it('computes each function', { timeout: timeouts.spinUpPpgDev }, async () => {
    await insert([[1, [3, 4, 0]]]);

    const row = await db
      .query(
        db.sql.public.item
          .select('dims', (f, fns) => fns.vectorDims(f.embedding))
          .select('norm', (f, fns) => fns.vectorNorm(f.embedding))
          .select('normalized', (f, fns) => fns.l2Normalize(f.embedding))
          .select('tail', (f, fns) => fns.subvector(f.embedding, 2, 2))
          .select('pastTheEnd', (f, fns) => fns.subvector(f.embedding, 2, 5))
          .select('bits', (f, fns) => fns.binaryQuantize(f.embedding))
          .select('normalizedDistance', (f, fns) => fns.l2Distance(fns.l2Normalize(f.embedding), q))
          .build(),
      )
      .firstOrThrow();

    expect(row).toEqual({
      dims: 3,
      norm: 5,
      normalized: [expect.closeTo(0.6, 6), expect.closeTo(0.8, 6), 0],
      tail: [4, 0],
      pastTheEnd: [4, 0],
      bits: '110',
      normalizedDistance: expect.closeTo(Math.sqrt(0.4 ** 2 + 0.2 ** 2 + 0), 6),
    });
  });

  it('averages and sums vectors through the ORM client and the query builder', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await insert([
      [1, [1, 2, 3]],
      [2, [3, 4, 5]],
    ]);

    const fromOrm = await db.orm.public.Item.aggregate((aggregate) => ({
      mean: aggregate.avg('embedding'),
      total: aggregate.sum('embedding'),
    }));
    const fromBuilder = await db
      .query(
        db.sql.public.item
          .select('mean', (f, fns) => fns.avg(f.embedding))
          .select('total', (f, fns) => fns.sum(f.embedding))
          .build(),
      )
      .firstOrThrow();
    const overNoRows = await db.orm.public.Item.where({ id: 3 }).aggregate((aggregate) => ({
      mean: aggregate.avg('embedding'),
    }));

    expect({ fromOrm, fromBuilder, overNoRows }).toEqual({
      fromOrm: { mean: [2, 3, 4], total: [4, 6, 8] },
      fromBuilder: { mean: [2, 3, 4], total: [4, 6, 8] },
      overNoRows: { mean: null },
    });
  });

  it('orders and filters by a distance in the ORM client', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await insert([
      [1, [1, 0, 0]],
      [2, [5, 5, 0]],
      [3, [1, 1, 0]],
    ]);

    const byL2 = await db.orm.public.Item.orderBy((p) => p.embedding.l2Distance(q).asc())
      .select('id')
      .all();
    const byInnerProduct = await db.orm.public.Item.orderBy((p) =>
      p.embedding.innerProduct(q).desc(),
    )
      .select('id')
      .all();
    const longVectors = await db.orm.public.Item.where((p) => p.embedding.vectorNorm().gt(2))
      .select('id')
      .all();

    expect({ byL2, byInnerProduct, longVectors }).toEqual({
      byL2: [{ id: 3 }, { id: 1 }, { id: 2 }],
      byInnerProduct: [{ id: 2 }, { id: 3 }, { id: 1 }],
      longVectors: [{ id: 2 }],
    });
  });

  it('finds the nearest rows by each distance, within maxDistance', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await insert([
      [1, [1, 0, 0]],
      [2, [5, 4, 0]],
      [3, [1, 1, 0]],
      [4, [-1, -1, 0]],
    ]);
    const nearest = (options?: Parameters<typeof db.orm.public.Item.using.embedding_nearest>[1]) =>
      (options === undefined
        ? db.orm.public.Item.using.embedding_nearest(q)
        : db.orm.public.Item.using.embedding_nearest(q, options)
      )
        .select('id')
        .all();

    expect({
      cosine: await nearest(),
      cosineWithin: await nearest(0.5),
      l2: await nearest({ distance: 'l2', maxDistance: 2 }),
      innerProduct: await nearest({ distance: 'innerProduct', maxDistance: -1.5 }),
      l1: await nearest({ distance: 'l1', precision: 'half' }),
    }).toEqual({
      cosine: [{ id: 3 }, { id: 2 }, { id: 1 }, { id: 4 }],
      cosineWithin: [{ id: 3 }, { id: 2 }, { id: 1 }],
      l2: [{ id: 3 }, { id: 1 }],
      innerProduct: [{ id: 2 }, { id: 3 }],
      l1: [{ id: 3 }, { id: 1 }, { id: 4 }, { id: 2 }],
    });
  });

  it('returns rows without a vector last from a table scan, and leaves them out of an index scan', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await driver!.query('ALTER TABLE item ALTER COLUMN embedding DROP NOT NULL');
    await insert([
      [1, [0, 1, 0]],
      [2, [1, 0, 0]],
    ]);
    await driver!.query('INSERT INTO item (id, embedding) VALUES (3, NULL)');
    const { sql: text, params } = db.toSql(
      db.orm.public.Item.using.embedding_nearest([1, 0, 0]).select('id').limit(5).prepared.all()
        .plan,
    );
    const idsWithout = async (scan: 'enable_seqscan' | 'enable_indexscan') => {
      await driver!.query('BEGIN');
      try {
        await driver!.query(`SET LOCAL ${scan} = off`);
        const { rows } = await driver!.query<{ id: number }>(
          text,
          params.map((param) => (Array.isArray(param) ? JSON.stringify(param) : param)),
        );
        return rows.map((row) => row.id);
      } finally {
        await driver!.query('ROLLBACK');
      }
    };

    expect({
      tableScan: await idsWithout('enable_indexscan'),
      indexScan: await idsWithout('enable_seqscan'),
      filtered: await db.orm.public.Item.where((p) => p.embedding.isNotNull())
        .using.embedding_nearest([1, 0, 0])
        .select('id')
        .all(),
    }).toEqual({ tableScan: [2, 1, 3], indexScan: [2, 1], filtered: [{ id: 2 }, { id: 1 }] });
  });

  describe('uses the HNSW index of the operator class that matches the distance', () => {
    async function indexesUsed(
      options: Parameters<typeof db.orm.public.Item.using.embedding_nearest>[1],
    ): Promise<readonly string[]> {
      const query = db.toSql(
        db.orm.public.Item.using
          .embedding_nearest([1, 0, 0], options)
          .select('id')
          .limit(5)
          .prepared.all().plan,
      );
      return (await indexesUsedWithoutSeqScan(driver!, query)).map((name) =>
        name.replace(/_[0-9a-f]{8}$/, ''),
      );
    }

    beforeEach(async () => {
      await driver!.query(
        "INSERT INTO item (id, embedding) SELECT n, ('[' || cos(n) || ',' || sin(n) || ',' || (n % 7) || ']')::vector FROM generate_series(1, 500) AS n",
      );
      await driver!.query('ANALYZE item');
    }, timeouts.spinUpPpgDev);

    it.each([
      ['cosine', undefined, 'item_cosine'],
      ['cosine', 'half', 'item_half_cosine'],
      ['l2', undefined, 'item_l2'],
      ['l2', 'half', 'item_half_l2'],
      ['innerProduct', undefined, 'item_ip'],
      ['innerProduct', 'half', 'item_half_ip'],
      ['l1', undefined, 'item_l1'],
      ['l1', 'half', 'item_half_l1'],
    ] as const)(
      '%s, precision %s',
      {
        timeout: timeouts.spinUpPpgDev,
      },
      async (distance, precision, index) => {
        expect(
          await indexesUsed(precision === undefined ? { distance } : { distance, precision }),
        ).toEqual([index]);
      },
    );
  });
});
