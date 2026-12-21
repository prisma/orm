/**
 * HNSW and IVFFlat indexes written as expression indexes, whose expression carries the operator
 * class, planned and applied against PGlite with `vector`, then planned again from the same
 * contract. Also pins what happens today to the same index written with `map:`, and to one
 * `contract infer` reads back from the database.
 */

import postgresAdapterDescriptor from '@internal/adapter-postgres/control';
import type { Contract } from '@internal/contract/types';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  createControlStack,
  type MigrationOperationPolicy,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { printPsl } from '@internal/psl-printer';
import type { SqlStorage } from '@internal/sql-contract/types';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pgvectorDescriptor from '../../src/exports/control';
import pgvectorPack from '../../src/exports/pack';
import pgvectorRuntime from '../../src/exports/runtime';
import { loadPslContract } from '../helpers/psl-contract';

const controlStack = createControlStack({
  family: sqlFamilyDescriptor,
  target: postgresTargetDescriptor,
  adapter: postgresAdapterDescriptor,
  driver: postgresDriverDescriptor,
  extensions: [pgvectorDescriptor],
});
const familyInstance = sqlFamilyDescriptor.create(controlStack);
const controlAdapter = postgresAdapterDescriptor.create(controlStack);
const frameworkComponents = [
  postgresTargetDescriptor,
  postgresAdapterDescriptor,
  postgresDriverDescriptor,
  pgvectorDescriptor,
] as const;

const withDrops: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

type ControlDriver = Awaited<ReturnType<typeof postgresDriverDescriptor.create>>;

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

  beforeEach(async () => {
    driver = await postgresDriverDescriptor.create(database.connectionString);
    await driver.query('drop extension if exists vector cascade');
    await driver.query('drop schema if exists public cascade');
    await driver.query('drop schema if exists prisma_contract cascade');
    await driver.query('drop schema if exists prisma cascade');
    await driver.query('create schema public');
    const prismaTables = await applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace: postgresTargetDescriptor.contractSpace!,
      driver,
      familyInstance,
      migrations: postgresTargetDescriptor.migrations,
      frameworkComponents,
    });
    if (!prismaTables.ok) {
      throw new Error(`Prisma's own tables: ${JSON.stringify(prismaTables.failure, null, 2)}`);
    }
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    if (driver) {
      await driver.close();
      driver = undefined;
    }
  }, timeouts.spinUpPpgDev);

  async function plan(contract: Contract<SqlStorage>, policy = INIT_ADDITIVE_POLICY) {
    const result = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
      contract,
      schema: await familyInstance.introspect({ driver: driver!, contract }),
      policy,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') {
      throw new Error(`planner failed: ${JSON.stringify(result, null, 2)}`);
    }
    return result.plan;
  }

  async function operationIds(
    contract: Contract<SqlStorage>,
    policy = INIT_ADDITIVE_POLICY,
  ): Promise<readonly string[]> {
    const planned = await plan(contract, policy);
    return (await Promise.all(planned.operations)).map((operation) => operation.id);
  }

  /** Plans the contract against the database and applies it; the runner verifies the schema after it. */
  async function apply(
    contract: Contract<SqlStorage>,
    policy = INIT_ADDITIVE_POLICY,
    strictVerification = true,
  ) {
    const planned = await plan(contract, policy);
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver: driver!,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned,
          migrationEdges: [
            buildFabricatedMigrationEdge({
              currentSignatureStorageHash: planned.origin?.storageHash,
              destinationStorageHash: planned.destination.storageHash,
              operationCount: planned.operations.length,
            }),
          ],
          driver: driver!,
          destinationContract: contract,
          policy,
          frameworkComponents,
          strictVerification,
        },
      ],
    });
  }

  async function applyOrThrow(contract: Contract<SqlStorage>, policy = INIT_ADDITIVE_POLICY) {
    const result = await apply(contract, policy);
    if (!result.ok) throw new Error(`runner failed: ${JSON.stringify(result.failure, null, 2)}`);
  }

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

  it('applies the model of the README and plans nothing more', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const contract = await loadPslContract(`extension vector {}

model Item {
  id        Int                @id
  embedding pgvector.Vector(3)

  @@index(expression: sql\`"embedding" vector_cosine_ops\`, type: "hnsw", options: { m: "16" }, name: "item_embedding_cosine")
  @@index(expression: sql\`"embedding" vector_cosine_ops\`, type: "ivfflat", options: { lists: "4" }, name: "item_ivfflat_cosine")
  @@map("item")
}
`);

    await applyOrThrow(contract);

    expect({ indexes: await indexDefinitions(), replanned: await operationIds(contract) }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX "?item_embedding_cosine_[0-9a-f]{8}"? ON public\.item USING hnsw \(embedding vector_cosine_ops\) WITH \(m='16'\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX "?item_ivfflat_cosine_[0-9a-f]{8}"? ON public\.item USING ivfflat \(embedding vector_cosine_ops\) WITH \(lists='4'\)$/,
        ),
      ],
      replanned: [],
    });
  });

  it('creates an index whose expression is rendered from its field in TypeScript, and plans nothing more', {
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
              embedding: field.column(type.pgvector.Vector(3)).column('item_embedding'),
            },
          }).sql(({ cols, constraints }) => ({
            table: 'item',
            indexes: [
              constraints.index({
                expression: {
                  fields: [cols.embedding],
                  render: ([column]) => `"${column?.name}" vector_l2_ops`,
                },
                type: 'ivfflat',
                options: { lists: 100 },
                name: 'item_embedding_l2',
              }),
            ],
          })),
        },
      }),
    );

    await applyOrThrow(contract);

    expect({ indexes: await indexDefinitions(), replanned: await operationIds(contract) }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX "?item_embedding_l2_[0-9a-f]{8}"? ON public\.item USING ivfflat \(item_embedding\) WITH \(lists='100'\)$/,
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
    await db.close();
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

  it('today builds an hnsw index over the field list, which fails to create', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const contract = await loadPslContract(
      itemSchema('  @@index([embedding], type: "hnsw", name: "item_embedding")'),
    );

    const result = await apply(contract);

    expect(result.ok ? 'applied' : result.failure).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: expect.stringContaining(
        'data type vector has no default operator class for access method "hnsw"',
      ),
      meta: { sqlState: '42704', databaseUnchanged: true },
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

  it('today infers such an index without its operator class, and the inferred contract plans nothing and verifies against the database it came from', {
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

    const verified = familyInstance.verifySchema({
      contract: inferredContract,
      schema: await familyInstance.introspect({ driver: driver!, contract: inferredContract }),
      strict: true,
      frameworkComponents,
    });

    expect({
      printed,
      replanned: await operationIds(inferredContract),
      verified: { ok: verified.ok, issues: verified.schema.issues },
    }).toEqual({
      printed: expect.stringMatching(
        /@@index\(\[embedding\], map: "item_embedding_cosine_[0-9a-f]{8}", type: "hnsw", options: \{ m: "16" \}\)/,
      ),
      replanned: [],
      verified: { ok: true, issues: [] },
    });
  });

  it('rebuilds nothing when the inferred line of an index Prisma created is rewritten to the expression form', {
    timeout: timeouts.spinUpPpgDev,
  }, async () => {
    const expressionForm = itemSchema(
      '  @@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", options: { m: "16" }, name: "item_embedding_cosine")',
    );
    await applyOrThrow(await loadPslContract(expressionForm));
    const printed = printPsl(
      await familyInstance.inferPslContract(await familyInstance.introspect({ driver: driver! })),
      { pslBlockDescriptors: controlStack.authoringContributions.pslBlockDescriptors },
    );
    const [inferredName] = printed.match(/item_embedding_cosine_[0-9a-f]{8}/) ?? [];

    expect({
      inferredName,
      indexes: await indexDefinitions(),
      replanned: await operationIds(await loadPslContract(expressionForm), withDrops),
    }).toEqual({
      inferredName: expect.any(String),
      indexes: [expect.stringContaining(`INDEX ${inferredName} ON`)],
      replanned: [],
    });
  });

  it('rebuilds a hand-made HNSW index once when it moves to the expression form, under a policy that allows drops', {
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

  it('keeps a hand-made HNSW index beside the new one under the additive policy of db init', {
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

    const planned = await operationIds(contract);
    // The CLI verifies each space without strict mode, so an index outside the contract is allowed.
    const result = await apply(contract, INIT_ADDITIVE_POLICY, false);

    expect({ planned, applied: result.ok, indexes: await indexDefinitions() }).toEqual({
      planned: [expect.stringMatching(/^index\.item\.item_embedding_cosine_[0-9a-f]{8}$/)],
      applied: true,
      indexes: [
        expect.stringMatching(/^CREATE INDEX "?item_embedding_cosine_[0-9a-f]{8}"? ON/),
        expect.stringMatching(/^CREATE INDEX item_embedding_idx ON/),
      ],
    });
  });
});

/** Every `Index Name` anywhere in an EXPLAIN plan tree. */
function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}
