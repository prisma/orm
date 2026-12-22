/**
 * btree_gin and btree_gist add operator classes and nothing else, so they have no package. These tests prove that declaring one lets a GIN or GiST index cover an ordinary column beside a column that needs GIN or GiST: it is created, a second plan is empty, and one index serves a filter on both. They live here because hstore gives a column that needs GIN or GiST, and this package's tests run on every pull request.
 */

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hstore } from '../src/exports/column-types';
import hstorePack from '../src/exports/pack';
import { controlClient } from './helpers/control';
import { loadPsl } from './helpers/psl';

const documentContract = <const Name extends 'btree_gin' | 'btree_gist'>(
  declared: readonly Name[],
  type: 'gin' | 'gist',
) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { hstore: hstorePack },
      entities: [extension('hstore'), ...declared.map((name) => extension(name))],
    },
    ({ field, model, type: column }) => ({
      models: {
        Document: model('Document', {
          fields: {
            id: field.column(column.Int()).id(),
            tenantId: field.column(column.Int()),
            tags: field.column(column.String()).many(),
            attributes: field.column(hstore()),
          },
        }).sql(({ cols, constraints }) => ({
          table: 'document',
          indexes: [
            constraints.index([cols.tenantId, type === 'gin' ? cols.tags : cols.attributes], {
              name: 'document_tenant',
              type,
              options: {},
            }),
          ],
        })),
      },
    }),
  );

const cases = [
  {
    module: 'btree_gin',
    type: 'gin',
    columns: '"tenantId", tags',
    filter: `"tenantId" = 1 AND tags @> ARRAY['a']`,
  },
  {
    module: 'btree_gist',
    type: 'gist',
    columns: '"tenantId", attributes',
    filter: `"tenantId" = 1 AND attributes @> 'colour=>red'`,
  },
] as const;

/** Every node of an EXPLAIN plan tree that reads an index. */
function indexScans(node: unknown): readonly { name: string; condition: string }[] {
  if (Array.isArray(node)) return node.flatMap(indexScans);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own =
    typeof record['Index Name'] === 'string'
      ? [{ name: record['Index Name'], condition: String(record['Index Cond']) }]
      : [];
  return [...own, ...Object.values(record).flatMap(indexScans)];
}

it(
  'creates the index of the README schema and plans nothing more',
  async () => {
    const database = await createDevDatabase();
    const control = await controlClient(database.connectionString);
    try {
      const contract = await loadPsl('btree-gin.prisma');
      const init = await control.dbInit(contract);
      if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
      const update = await control.planUpdate(contract);
      if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

      expect(update.value.plan.operations).toEqual([]);
    } finally {
      await control.close();
      await database.close();
    }
  },
  timeouts.spinUpPpgDev,
);

describe.each(cases)(
  'a multi-column $type index with $module',
  ({ module, type, columns, filter }) => {
    let database: Awaited<ReturnType<typeof createDevDatabase>>;
    let control: Awaited<ReturnType<typeof controlClient>>;

    beforeEach(async () => {
      database = await createDevDatabase();
      control = await controlClient(database.connectionString);
    }, timeouts.spinUpPpgDev);

    afterEach(async () => {
      await control?.close();
      await database?.close();
    }, timeouts.spinUpPpgDev);

    it(
      'is created, plans nothing more, and serves a filter on both columns',
      async () => {
        const contract = documentContract([module], type);
        const init = await control.dbInit(contract);
        if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
        const update = await control.planUpdate(contract);
        if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

        const { definitions, scans } = await withClient(
          database.connectionString,
          async (client) => {
            const indexes = await client.query<{ indexdef: string }>(
              "SELECT indexdef FROM pg_indexes WHERE tablename = 'document' AND indexname <> 'document_pkey'",
            );
            await client.query('BEGIN');
            await client.query('SET LOCAL enable_seqscan = off');
            const plan = await client.query(
              `EXPLAIN (FORMAT JSON) SELECT id FROM document WHERE ${filter}`,
            );
            await client.query('ROLLBACK');
            return {
              definitions: indexes.rows.map((row) => row.indexdef),
              scans: indexScans(plan.rows[0]['QUERY PLAN']),
            };
          },
        );

        expect({ definitions, secondPlan: update.value.plan.operations, scans }).toEqual({
          definitions: [
            expect.stringMatching(
              new RegExp(
                `^CREATE INDEX document_tenant_[0-9a-f]{8} ON public\\.document USING ${type} \\(${columns}\\)$`,
              ),
            ),
          ],
          secondPlan: [],
          scans: [
            {
              name: expect.stringMatching(/^document_tenant_[0-9a-f]{8}$/),
              condition: expect.stringMatching(
                new RegExp(`(?=.*"tenantId" =)(?=.*${type === 'gin' ? 'tags' : 'attributes'} @>)`),
              ),
            },
          ],
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'cannot be created without the module',
      async () => {
        const init = await control.dbInit(documentContract([], type));

        if (init.ok) expect.unreachable(`created the ${type} index without ${module}`);
        expect({
          why: init.failure.why,
          databaseUnchanged: init.failure.meta?.['databaseUnchanged'],
        }).toEqual({
          why: expect.stringContaining(
            `data type integer has no default operator class for access method "${type}"`,
          ),
          databaseUnchanged: true,
        });
      },
      timeouts.spinUpPpgDev,
    );
  },
);
