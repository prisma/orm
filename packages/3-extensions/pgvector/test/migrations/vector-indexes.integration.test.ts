/**
 * HNSW and IVFFlat indexes written as expression indexes, whose expression carries the operator
 * class, planned and applied against PGlite with `vector`, then planned again from the same
 * contract. Also pins what happens today to the same index written with `map:`, and to one
 * `contract infer` reads back from the database.
 */

import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { printPsl } from '@internal/psl-printer';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pgvectorPack from '../../src/exports/pack';
import pgvectorRuntime from '../../src/exports/runtime';
import { loadPslContract } from '../helpers/psl-contract';
import {
  type ControlDriver,
  connectToEmptyDatabase,
  controlStack,
  familyInstance,
  indexNames,
  migrations,
} from '../helpers/vector-database';

const withDrops: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

const itemSchema = (indexes: string) => `extension vector {}

model Item {
  id        Int                @id
  embedding pgvector.Vector(3)

${indexes}
  @@map("item")
}
`;

describe('pgvector expression indexes against PGlite', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: ControlDriver | undefined;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    if (database) await database.close();
  }, timeouts.spinUpPpgDev);

  let operationIds: ReturnType<typeof migrations>['operationIds'];
  let apply: ReturnType<typeof migrations>['apply'];
  let applyOrThrow: ReturnType<typeof migrations>['applyOrThrow'];

  beforeEach(async () => {
    driver = await connectToEmptyDatabase(database.connectionString);
    ({ operationIds, apply, applyOrThrow } = migrations(driver));
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    if (driver) {
      await driver.close();
      driver = undefined;
    }
  }, timeouts.spinUpPpgDev);

  async function indexDefinitions(): Promise<readonly string[]> {
    const { rows } = await driver!.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'item' AND indexname <> 'item_pkey' ORDER BY indexname",
    );
    return rows.map((row) => row.indexdef);
  }

  // Postgres prints no operator class where it is the access method's default, as vector_l2_ops is for ivfflat.
  it('creates an index for each operator class and index type, and plans nothing more', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const contract = await loadPslContract(
      itemSchema(`  @@index(expression: sql\`"embedding" vector_l2_ops\`, type: "hnsw", options: { m: "16", ef_construction: "64" }, name: "item_hnsw_l2")
  @@index(expression: sql\`"embedding" vector_ip_ops\`, type: "hnsw", name: "item_hnsw_ip")
  @@index(expression: sql\`"embedding" vector_cosine_ops\`, type: "hnsw", name: "item_hnsw_cosine")
  @@index(expression: sql\`"embedding" vector_l1_ops\`, type: "hnsw", name: "item_hnsw_l1")
  @@index(expression: sql\`"embedding" vector_l2_ops\`, type: "ivfflat", options: { lists: "4" }, name: "item_ivfflat_l2")
  @@index(expression: sql\`"embedding" vector_ip_ops\`, type: "ivfflat", options: { lists: "4" }, name: "item_ivfflat_ip")
  @@index(expression: sql\`"embedding" vector_cosine_ops\`, type: "ivfflat", options: { lists: "4" }, name: "item_ivfflat_cosine")`),
    );

    await applyOrThrow(contract);

    expect({ indexes: await indexDefinitions(), replanned: await operationIds(contract) }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX "?item_hnsw_cosine_[0-9a-f]{8}"? ON public\.item USING hnsw \(embedding vector_cosine_ops\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?item_hnsw_ip_[0-9a-f]{8}"? ON public\.item USING hnsw \(embedding vector_ip_ops\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?item_hnsw_l1_[0-9a-f]{8}"? ON public\.item USING hnsw \(embedding vector_l1_ops\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?item_hnsw_l2_[0-9a-f]{8}"? ON public\.item USING hnsw \(embedding vector_l2_ops\) WITH \(m='16', ef_construction='64'\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?item_ivfflat_cosine_[0-9a-f]{8}"? ON public\.item USING ivfflat \(embedding vector_cosine_ops\) WITH \(lists='4'\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?item_ivfflat_ip_[0-9a-f]{8}"? ON public\.item USING ivfflat \(embedding vector_ip_ops\) WITH \(lists='4'\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?item_ivfflat_l2_[0-9a-f]{8}"? ON public\.item USING ivfflat \(embedding\) WITH \(lists='4'\)$/,
        ),
      ],
      replanned: [],
    });
  });

  it('creates a half-precision index on the column cast to halfvec, and plans nothing more', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const contract = await loadPslContract(
      itemSchema(
        '  @@index(expression: sql`("embedding"::halfvec(3)) halfvec_cosine_ops`, type: "hnsw", name: "item_half_cosine")',
      ),
    );

    await applyOrThrow(contract);

    expect({ indexes: await indexDefinitions(), replanned: await operationIds(contract) }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX "?item_half_cosine_[0-9a-f]{8}"? ON public\.item USING hnsw \(\(\(embedding\)::halfvec\(3\)\) halfvec_cosine_ops\)$/,
        ),
      ],
      replanned: [],
    });
  });

  it('uses the HNSW cosine index for the nearest-neighbour query of the ORM client', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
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
                options: { m: 16, ef_construction: 64 },
                name: 'item_embedding_cosine',
              }),
            ],
          })),
        },
      }),
    );
    await applyOrThrow(contract);
    await driver!.query(
      "INSERT INTO item (id, embedding) SELECT n, ('[' || cos(n) || ',' || sin(n) || ',' || (n % 7) || ']')::vector FROM generate_series(1, 500) AS n",
    );
    await driver!.query('ANALYZE item');
    // PGlite's planner prefers a sequential scan over 500 rows, so the test turns it off to see that the index can serve the query.
    await driver!.query('SET enable_seqscan = off');

    const db = postgres({
      contract,
      url: database.connectionString,
      extensions: [pgvectorRuntime],
    });
    const query = db.toSql(
      db.orm.public.Item.using.embedding_nearest([1, 0, 0]).select('id').limit(5).prepared.all()
        .plan,
    );
    const explained = await driver!.query<{ 'QUERY PLAN': unknown }>(
      `EXPLAIN (FORMAT JSON) ${query.sql}`,
      query.params.map((param) => (Array.isArray(param) ? JSON.stringify(param) : param)),
    );

    expect({
      sql: query.sql,
      indexes: indexNames(explained.rows[0]?.['QUERY PLAN']),
    }).toEqual({
      sql: expect.stringContaining('ORDER BY "item"."embedding" <=> $1'),
      indexes: [expect.stringMatching(/^item_embedding_cosine_[0-9a-f]{8}$/)],
    });
  });

  it('today cannot apply the same index written with map:, because introspection drops the operator class', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const contract = await loadPslContract(
      itemSchema(
        '  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", map: "item_embedding_cosine")',
      ),
    );

    const result = await apply(contract);

    expect(result.ok ? 'applied' : result.failure).toMatchObject({
      code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      meta: {
        databaseUnchanged: true,
        schemaIssues: [
          {
            path: ['database', 'public', 'item', 'index:item_embedding_cosine'],
            expected: { expression: '"embedding" vector_cosine_ops', type: 'hnsw' },
            actual: { columns: ['embedding'], type: 'hnsw' },
          },
        ],
      },
    });
  });

  it('today infers such an index without its operator class, and the inferred contract plans nothing against the database it came from', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await applyOrThrow(
      await loadPslContract(
        itemSchema(
          '  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { m: "16" }, name: "item_embedding_cosine")',
        ),
      ),
    );

    const printed = printPsl(
      await familyInstance.inferPslContract(await familyInstance.introspect({ driver: driver! })),
      { pslBlockDescriptors: controlStack.authoringContributions.pslBlockDescriptors },
    );
    const inferredContract = await loadPslContract(printed.replace('// use prisma-8\n', ''));

    expect({ printed, replanned: await operationIds(inferredContract) }).toEqual({
      printed: expect.stringMatching(
        /@@index\(\[embedding\], map: "item_embedding_cosine_[0-9a-f]{8}", type: "hnsw", options: \{ m: "16" \}\)/,
      ),
      replanned: [],
    });
  });

  it('rebuilds an existing HNSW index once when it moves to the expression form', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    await applyOrThrow(await loadPslContract(itemSchema('')));
    await driver!.query(
      'CREATE INDEX item_embedding_idx ON item USING hnsw (embedding vector_cosine_ops)',
    );
    const contract = await loadPslContract(
      itemSchema(
        '  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", name: "item_embedding_cosine")',
      ),
    );

    const planned = await operationIds(contract, withDrops);
    await applyOrThrow(contract, withDrops);

    expect({ planned, replanned: await operationIds(contract, withDrops) }).toEqual({
      planned: [
        'dropIndex.item.item_embedding_idx',
        expect.stringMatching(/^index\.item\.item_embedding_cosine_[0-9a-f]{8}$/),
      ],
      replanned: [],
    });
  });
});
