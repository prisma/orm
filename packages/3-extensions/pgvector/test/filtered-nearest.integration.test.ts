/**
 * `<field>_nearest` with a `where` on another column. PostgreSQL applies the `where` to the rows the HNSW index hands over, so a search inside a small tenant can return fewer rows than its limit; `hnsw.iterative_scan`, new in pgvector 0.8.0, makes the index go on until there are enough.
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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
          tenantId: field.column(type.Int()),
          embedding: field.column(type.pgvector.Vector(3)),
        },
      }).sql(({ constraints }) => ({
        table: 'item',
        indexes: [
          constraints.index({
            expression: sql`"embedding" vector_cosine_ops`,
            type: 'hnsw',
            options: {},
            name: 'item_embedding_cosine',
          }),
        ],
      })),
    },
  }),
);

const tenantId = 7;
const queryVector = [1, 0, 0];

describe('nearest rows of one tenant', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: ControlDriver;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    driver = await connectToEmptyDatabase(database.connectionString);
    await migrations(driver).applyOrThrow(contract);
    // The angle to the query vector grows with n, and tenant 7 owns every 50th row, so the 40 rows the index reads by default hold none of its rows.
    await driver.query(
      `INSERT INTO item (id, "tenantId", embedding)
       SELECT n, CASE WHEN n % 50 = 0 THEN 7 ELSE 1 END, ARRAY[cos(n * 0.001), sin(n * 0.001), 0]::real[]::vector
       FROM generate_series(1, 2000) AS n`,
    );
    db = postgres({ contract, url: database.connectionString, extensions: [pgvectorRuntime] });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await driver?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('uses the HNSW index with a where on another column', async () => {
    const query = db.toSql(
      db.orm.public.Item.where((p) => p.tenantId.eq(tenantId))
        .using.embedding_nearest(queryVector)
        .select('id')
        .limit(5)
        .prepared.all().plan,
    );

    expect(await indexesUsedWithoutSeqScan(driver, query)).toEqual([
      expect.stringMatching(/^item_embedding_cosine_[0-9a-f]{8}$/),
    ]);
  });

  it('fills the limit from the index with hnsw.iterative_scan, and falls short without it', async () => {
    const search = (iterative: boolean) =>
      db.transaction(async (tx) => {
        await tx.execute(tx.raw.sql`SET LOCAL enable_seqscan = off`.affectedCount().build());
        if (iterative) {
          await tx.execute(
            tx.raw.sql`SET LOCAL hnsw.iterative_scan = strict_order`.affectedCount().build(),
          );
        }
        return tx.orm.public.Item.where((p) => p.tenantId.eq(tenantId))
          .using.embedding_nearest(queryVector)
          .select('id')
          .limit(5)
          .all();
      });

    expect({ without: await search(false), with: await search(true) }).toEqual({
      without: [],
      with: [{ id: 50 }, { id: 100 }, { id: 150 }, { id: 200 }, { id: 250 }],
    });
  });

  it('stops after hnsw.max_scan_tuples rows, so raising it fills the limit', async () => {
    const search = (maxScanTuples: string) =>
      db.transaction(async (tx) => {
        await tx.execute(tx.raw.sql`SET LOCAL enable_seqscan = off`.affectedCount().build());
        await tx.execute(
          tx.raw.sql`SET LOCAL hnsw.iterative_scan = strict_order`.affectedCount().build(),
        );
        await tx
          .query(
            tx.raw.sql`SELECT set_config('hnsw.max_scan_tuples', ${maxScanTuples}, true) AS value`
              .returnsRow({ value: 'pg/text@1' })
              .build(),
          )
          .toArray();
        const rows = await tx.orm.public.Item.where((p) => p.tenantId.eq(tenantId))
          .using.embedding_nearest(queryVector)
          .select('id')
          .limit(5)
          .all();
        return rows.length;
      });

    expect(await search('1')).toBeLessThan(5);
    expect(await search('2000')).toBe(5);
  });

  it('finds the exact nearest rows through an index on the filter column, with no iterative scan', async () => {
    await driver.query('CREATE INDEX item_tenant ON item ("tenantId")');
    await driver.query('ANALYZE item');
    try {
      const nearest = db.orm.public.Item.where((p) => p.tenantId.eq(tenantId))
        .using.embedding_nearest(queryVector)
        .select('id')
        .limit(5);

      expect({
        indexes: await indexesUsedWithoutSeqScan(driver, db.toSql(nearest.prepared.all().plan)),
        rows: await nearest.all(),
      }).toEqual({
        indexes: ['item_tenant'],
        rows: [{ id: 50 }, { id: 100 }, { id: 150 }, { id: 200 }, { id: 250 }],
      });
    } finally {
      await driver.query('DROP INDEX item_tenant');
    }
  });
});
