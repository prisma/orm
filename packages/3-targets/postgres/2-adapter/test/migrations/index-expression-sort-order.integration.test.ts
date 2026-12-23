import { asNamespaceId, type Contract, coreHash, profileHash } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage } from '@internal/sql-contract/types';
import { computeIndexContentHash } from '@internal/sql-schema-ir/naming';
import postgresTargetDescriptor from '@internal/target-postgres/control';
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
  resetDatabase,
  synthEdges,
  testTimeout,
} from './fixtures/runner-fixtures';

const EXPRESSION = '"price" DESC';
const PREFIX = 'item_price_desc';
const WIRE_NAME = `${PREFIX}_${computeIndexContentHash({ expression: EXPRESSION, unique: false })}`;
const EXACT_NAME = 'item_price_desc_idx';

function buildContract(index: { name: string; prefix?: string }): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('index-expression-sort-order'),
    storage: new SqlStorage({
      storageHash: coreHash('index-expression-sort-order'),
      namespaces: {
        public: postgresCreateNamespace({
          id: asNamespaceId('public'),
          entries: {
            table: {
              item: {
                columns: {
                  id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
                  price: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
                },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: [{ ...index, expression: EXPRESSION, unique: false }],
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

describe('expression index that is a plain column with a sort order', {
  concurrent: false,
}, () => {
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

  async function applyContract(contract: Contract<SqlStorage>) {
    const planner = postgresTargetDescriptor.createPlanner(controlAdapter);
    const runner = postgresTargetDescriptor.createRunner(familyInstance);
    const result = planner.plan({
      contract,
      schema: emptySchema,
      policy: INIT_ADDITIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (result.kind !== 'success') throw new Error('planner failed');
    return runner.execute({
      driver: driver!,
      perSpaceOptions: [
        {
          space: result.plan.spaceId ?? APP_SPACE_ID,
          plan: result.plan,
          migrationEdges: synthEdges(result.plan),
          driver: driver!,
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
        },
      ],
    });
  }

  async function indexDefinition(name: string): Promise<string | undefined> {
    const result = await driver!.query<{ indexdef: string }>(
      'SELECT pg_get_indexdef(c.oid) AS indexdef FROM pg_class c WHERE c.relname = $1',
      [name],
    );
    return result.rows[0]?.indexdef;
  }

  it('wire-named index is created, introspects as a column with its direction, and verifies clean', {
    timeout: testTimeout,
  }, async () => {
    const contract = buildContract({ name: WIRE_NAME, prefix: PREFIX });
    const executeResult = await applyContract(contract);
    if (!executeResult.ok) {
      throw new Error(`Runner failed:\n${formatRunnerFailure(executeResult.failure)}`);
    }

    expect(await indexDefinition(WIRE_NAME)).toMatch(/\(price DESC\)$/);

    const introspected = await familyInstance.introspect({ driver: driver!, contract });
    PostgresDatabaseSchemaNode.assert(introspected);
    const live = introspected.namespaces['public']!.tables['item']?.indexes.find(
      (i) => i.name === WIRE_NAME,
    );
    expect(live?.columns).toEqual([{ name: 'price', direction: 'desc' }]);
    expect(live?.expression).toBeUndefined();

    const verifyResult = familyInstance.verifySchema({
      contract,
      schema: introspected,
      strict: true,
      frameworkComponents,
    });
    expect(verifyResult.schema.issues).toEqual([]);
    expect(verifyResult.ok).toBe(true);
  });

  it('exact-named index reports an index mismatch on verify', {
    timeout: testTimeout,
  }, async () => {
    const contract = buildContract({ name: EXACT_NAME });
    const executeResult = await applyContract(contract);
    expect(executeResult.ok).toBe(false);
    if (executeResult.ok) return;
    expect(executeResult.failure.code).toBe('MIGRATION.SCHEMA_VERIFY_FAILED');
    expect(executeResult.failure.meta.schemaIssues).toEqual([
      expect.objectContaining({
        path: ['database', 'public', 'item', `index:${EXACT_NAME}`],
      }),
    ]);

    await driver!.query('CREATE TABLE item (id int PRIMARY KEY, price int NOT NULL)');
    await driver!.query(`CREATE INDEX "${EXACT_NAME}" ON item ("price" DESC)`);
    expect(await indexDefinition(EXACT_NAME)).toMatch(/\(price DESC\)$/);

    const introspected = await familyInstance.introspect({ driver: driver!, contract });
    PostgresDatabaseSchemaNode.assert(introspected);
    const live = introspected.namespaces['public']!.tables['item']?.indexes.find(
      (i) => i.name === EXACT_NAME,
    );
    expect(live?.columns).toEqual([{ name: 'price', direction: 'desc' }]);
    expect(live?.expression).toBeUndefined();

    const verifyResult = familyInstance.verifySchema({
      contract,
      schema: introspected,
      strict: true,
      frameworkComponents,
    });
    expect(verifyResult.ok).toBe(false);
    expect(verifyResult.schema.issues).toEqual([
      {
        path: ['database', 'public', 'item', `index:${EXACT_NAME}`],
        expected: expect.objectContaining({ expression: EXPRESSION }),
        actual: expect.objectContaining({ columns: [{ name: 'price', direction: 'desc' }] }),
      },
    ]);
  });
});
