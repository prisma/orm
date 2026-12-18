import { asNamespaceId, type Contract, coreHash, profileHash } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
} from '@internal/framework-components/control';
import { SqlStorage } from '@internal/sql-contract/types';
import { computeIndexContentHash, type IndexColumn } from '@internal/sql-schema-ir/naming';
import { CreateIndexCall } from '@internal/target-postgres/op-factory-call';
import {
  PostgresDatabaseSchemaNode,
  postgresCreateNamespace,
} from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  emptySchema,
  familyInstance,
  formatRunnerFailure,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  synthEdges,
  testTimeout,
} from './fixtures/runner-fixtures';

const RECONCILIATION_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

interface OrderingCase {
  readonly label: string;
  readonly columns: readonly IndexColumn[];
  readonly raw: string;
  readonly definition: string;
  readonly introspected: readonly IndexColumn[];
}

const CASES: readonly OrderingCase[] = [
  {
    label: 'ASC',
    columns: [{ name: 'a', direction: 'asc' }],
    raw: 'a ASC',
    definition: '(a)',
    introspected: ['a'],
  },
  {
    label: 'DESC',
    columns: [{ name: 'a', direction: 'desc' }],
    raw: 'a DESC',
    definition: '(a DESC)',
    introspected: [{ name: 'a', direction: 'desc' }],
  },
  {
    label: 'DESC NULLS LAST',
    columns: [{ name: 'a', direction: 'desc', nulls: 'last' }],
    raw: 'a DESC NULLS LAST',
    definition: '(a DESC NULLS LAST)',
    introspected: [{ name: 'a', direction: 'desc', nulls: 'last' }],
  },
  {
    label: 'ASC NULLS FIRST',
    columns: [{ name: 'a', direction: 'asc', nulls: 'first' }],
    raw: 'a ASC NULLS FIRST',
    definition: '(a NULLS FIRST)',
    introspected: [{ name: 'a', nulls: 'first' }],
  },
  {
    label: 'mixed columns',
    columns: ['a', { name: 'b', direction: 'desc' }, { name: 'c', nulls: 'first' }],
    raw: 'a, b DESC, c NULLS FIRST',
    definition: '(a, b DESC, c NULLS FIRST)',
    introspected: ['a', { name: 'b', direction: 'desc' }, { name: 'c', nulls: 'first' }],
  },
];

const REDUNDANT_SPELLINGS: readonly OrderingCase[] = [
  {
    label: 'DESC NULLS FIRST',
    columns: [],
    raw: 'a DESC NULLS FIRST',
    definition: '(a DESC)',
    introspected: [{ name: 'a', direction: 'desc' }],
  },
  {
    label: 'ASC NULLS LAST',
    columns: [],
    raw: 'a ASC NULLS LAST',
    definition: '(a)',
    introspected: ['a'],
  },
];

const EXACT_NAME = 'item_ordered_idx';

function wireIndex(columns: readonly IndexColumn[]) {
  const prefix = 'item_ordered_idx';
  return {
    name: `${prefix}_${computeIndexContentHash({ columns, unique: false })}`,
    prefix,
    columns,
    unique: false,
  };
}

function exactIndex(columns: readonly IndexColumn[]) {
  return { name: EXACT_NAME, columns, unique: false };
}

function buildContract(index: {
  readonly name: string;
  readonly prefix?: string;
  readonly columns: readonly IndexColumn[];
  readonly unique: boolean;
}): Contract<SqlStorage> {
  const int = { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false };
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('index-column-ordering'),
    storage: new SqlStorage({
      storageHash: coreHash('index-column-ordering'),
      namespaces: {
        public: postgresCreateNamespace({
          id: asNamespaceId('public'),
          entries: {
            table: {
              item: {
                columns: { id: int, a: int, b: int, c: int },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: [index],
                foreignKeys: [],
              },
            },
          },
        }),
      },
    }),
    domain: applicationDomainOf({ models: {} }),
    roots: {},
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

describe('index column ordering against Postgres', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver | undefined;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    if (database) await database.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
  }, testTimeout);

  afterEach(async () => {
    if (driver) {
      await driver.close();
      driver = undefined;
    }
  }, testTimeout);

  function planFor(
    contract: Contract<SqlStorage>,
    schema: Parameters<
      ReturnType<typeof postgresTargetDescriptor.createPlanner>['plan']
    >[0]['schema'],
    policy: MigrationOperationPolicy,
  ) {
    return postgresTargetDescriptor.createPlanner(controlAdapter).plan({
      contract,
      schema,
      policy,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
  }

  async function applyContract(contract: Contract<SqlStorage>) {
    const planned = planFor(contract, emptySchema, INIT_ADDITIVE_POLICY);
    if (planned.kind !== 'success') throw new Error('planner failed');
    const runner = postgresTargetDescriptor.createRunner(familyInstance);
    const result = await runner.execute({
      driver: driver!,
      perSpaceOptions: [
        {
          space: planned.plan.spaceId ?? APP_SPACE_ID,
          plan: planned.plan,
          migrationEdges: synthEdges(planned.plan),
          driver: driver!,
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
        },
      ],
    });
    if (!result.ok) throw new Error(`Runner failed:\n${formatRunnerFailure(result.failure)}`);
  }

  async function indexDefinition(name: string): Promise<string | undefined> {
    const result = await driver!.query<{ indexdef: string }>(
      'SELECT pg_get_indexdef(c.oid) AS indexdef FROM pg_class c WHERE c.relname = $1',
      [name],
    );
    return result.rows[0]?.indexdef;
  }

  async function liveColumns(contract: Contract<SqlStorage>, name: string) {
    const introspected = await familyInstance.introspect({ driver: driver!, contract });
    PostgresDatabaseSchemaNode.assert(introspected);
    const index = introspected.namespaces['public']?.tables['item']?.indexes.find(
      (candidate) => candidate.name === name,
    );
    return { introspected, columns: index?.columns, expression: index?.expression };
  }

  async function createRawTable() {
    await driver!.query(
      'CREATE TABLE item (id int PRIMARY KEY, a int NOT NULL, b int NOT NULL, c int NOT NULL)',
    );
  }

  describe.each(CASES)('a contract that states $label', (ordering) => {
    it('applies, introspects, plans nothing more and verifies clean', {
      timeout: testTimeout,
    }, async () => {
      const index = wireIndex(ordering.columns);
      const contract = buildContract(index);
      await applyContract(contract);

      expect(await indexDefinition(index.name)).toMatch(
        new RegExp(`USING btree ${ordering.definition.replace(/[()]/g, '\\$&')}$`),
      );
      const live = await liveColumns(contract, index.name);
      expect(live.columns).toEqual(ordering.introspected);
      expect(live.expression).toBeUndefined();

      const replanned = planFor(contract, live.introspected, RECONCILIATION_POLICY);
      expect(replanned).toMatchObject({ kind: 'success', plan: { operations: [] } });

      const verifyResult = familyInstance.verifySchema({
        contract,
        schema: live.introspected,
        strict: true,
        frameworkComponents,
      });
      expect(verifyResult.schema.issues).toEqual([]);
      expect(verifyResult.ok).toBe(true);
    });
  });

  describe.each([...CASES, ...REDUNDANT_SPELLINGS])('a raw-SQL index with $label', (ordering) => {
    it('introspects as the columns it holds and reads its definition from the database', {
      timeout: testTimeout,
    }, async () => {
      await createRawTable();
      await driver!.query(`CREATE INDEX "${EXACT_NAME}" ON item (${ordering.raw})`);

      expect(await indexDefinition(EXACT_NAME)).toMatch(
        new RegExp(`USING btree ${ordering.definition.replace(/[()]/g, '\\$&')}$`),
      );
      const live = await liveColumns(buildContract(exactIndex(['a'])), EXACT_NAME);
      expect(live.columns).toEqual(ordering.introspected);
    });
  });

  describe('a raw-SQL index that mixes a column with ordering and an expression', () => {
    it('introspects as one expression string and no columns', {
      timeout: testTimeout,
    }, async () => {
      await createRawTable();
      await driver!.query(`CREATE INDEX "${EXACT_NAME}" ON item (a DESC, lower(b::text))`);

      expect(await indexDefinition(EXACT_NAME)).toEqual(
        'CREATE INDEX item_ordered_idx ON public.item USING btree (a DESC, lower((b)::text))',
      );
      const live = await liveColumns(buildContract(exactIndex(['a'])), EXACT_NAME);
      expect(live.columns).toBeUndefined();
      expect(live.expression).toEqual('a, lower(b::text)');
    });
  });

  describe('a raw-SQL index with an INCLUDE column', () => {
    it('reads the INCLUDE column as a key column today, bare and without ordering', {
      timeout: testTimeout,
    }, async () => {
      await createRawTable();
      await driver!.query(`CREATE INDEX "${EXACT_NAME}" ON item (a DESC) INCLUDE (b)`);

      expect(await indexDefinition(EXACT_NAME)).toEqual(
        'CREATE INDEX item_ordered_idx ON public.item USING btree (a DESC) INCLUDE (b)',
      );
      const live = await liveColumns(buildContract(exactIndex(['a'])), EXACT_NAME);
      expect(live.columns).toEqual([{ name: 'a', direction: 'desc' }, 'b']);
    });
  });

  describe.each(CASES.filter((ordering) => ordering.label !== 'ASC'))(
    'a live index with $label against a contract that states bare columns',
    (ordering) => {
      it('reports an index mismatch and plans a change', { timeout: testTimeout }, async () => {
        await createRawTable();
        await driver!.query(`CREATE INDEX "${EXACT_NAME}" ON item (${ordering.raw})`);
        const bare = buildContract(
          exactIndex(
            ordering.introspected.map((column) =>
              typeof column === 'string' ? column : column.name,
            ),
          ),
        );
        const { introspected } = await liveColumns(bare, EXACT_NAME);

        const verifyResult = familyInstance.verifySchema({
          contract: bare,
          schema: introspected,
          strict: true,
          frameworkComponents,
        });
        expect(verifyResult.ok).toBe(false);
        expect(verifyResult.schema.issues).toEqual([
          expect.objectContaining({
            path: ['database', 'public', 'item', `index:${EXACT_NAME}`],
          }),
        ]);

        const planned = planFor(bare, introspected, RECONCILIATION_POLICY);
        expect(planned).toEqual({
          kind: 'failure',
          conflicts: [
            expect.objectContaining({
              kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
              summary: `database/public/item/index:${EXACT_NAME}`,
            }),
          ],
        });
      });
    },
  );

  describe.each(CASES.filter((ordering) => ordering.label !== 'ASC'))(
    'a wire-named live index with $label against a contract that states bare columns',
    (ordering) => {
      it('reports the index missing and plans to drop it and create the bare one', {
        timeout: testTimeout,
      }, async () => {
        await applyContract(buildContract(wireIndex(ordering.columns)));
        const bareNames = ordering.introspected.map((column) =>
          typeof column === 'string' ? column : column.name,
        );
        const bare = buildContract(wireIndex(bareNames));
        const { introspected } = await liveColumns(bare, wireIndex(ordering.columns).name);

        const verifyResult = familyInstance.verifySchema({
          contract: bare,
          schema: introspected,
          strict: true,
          frameworkComponents,
        });
        expect(verifyResult.ok).toBe(false);

        const planned = planFor(bare, introspected, RECONCILIATION_POLICY);
        if (planned.kind !== 'success') throw new Error('expected a plan');
        const operations = await Promise.all(planned.plan.operations);
        expect(operations.map((operation) => operation.label)).toEqual([
          expect.stringMatching(/^Drop index/),
          expect.stringMatching(/^Create index/),
        ]);
      });
    },
  );

  describe('the postcheck of a created index', () => {
    async function postcheckHolds(call: CreateIndexCall): Promise<boolean> {
      const op = await call.toOp(controlAdapter);
      const result = await driver!.query<{ result: boolean }>(op.postcheck[0]!.sql, [
        ...(op.postcheck[0]!.params ?? []),
      ]);
      return result.rows[0]?.result ?? false;
    }

    it.each([
      ['the same ordering', 'a DESC NULLS LAST', true],
      ['a different direction', 'a ASC', false],
      ['different nulls', 'a DESC', false],
    ])('against a live index with %s: %s', async (_label, raw, holds) => {
      await createRawTable();
      await driver!.query(`CREATE INDEX "${EXACT_NAME}" ON item (${raw})`);
      const call = new CreateIndexCall('public', 'item', EXACT_NAME, {
        columns: [{ name: 'a', direction: 'desc', nulls: 'last' }],
      });
      expect(await postcheckHolds(call)).toBe(holds);
    });

    it('treats default nulls as the ones the database stores', async () => {
      await createRawTable();
      await driver!.query(`CREATE INDEX "${EXACT_NAME}" ON item (a DESC, b)`);
      const call = new CreateIndexCall('public', 'item', EXACT_NAME, {
        columns: [
          { name: 'a', direction: 'desc', nulls: 'first' },
          { name: 'b', direction: 'asc' },
        ],
      });
      expect(await postcheckHolds(call)).toBe(true);
    });
  });
});
