import { coreHash } from '@internal/contract/types';
import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import { createMigrationPlan, INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { SqlStorage } from '@internal/sql-contract/types';
import sqliteTargetDescriptor from '@internal/target-sqlite/control';
import type { SqlitePlanTargetDetails } from '@internal/target-sqlite/planner-target-details';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  contract,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  LEDGER_TEST_SPACE_ID,
  type TestDatabase,
} from './fixtures/runner-fixtures';

const START = 'start';
const MIDDLE = 'middle';
const DESTINATION = contract.storage.storageHash;

type Operation = SqlMigrationPlanOperation<SqlitePlanTargetDetails>;

const createTable = (name: string, overrides: Partial<Operation> = {}): Operation => ({
  id: `table.${name}`,
  label: `Create ${name}`,
  operationClass: 'additive',
  invariantId: `${name}-made`,
  target: { id: 'sqlite', details: { objectType: 'table', name } },
  precheck: [],
  execute: [{ description: `create ${name}`, sql: `CREATE TABLE ${name} (id INTEGER)` }],
  postcheck: [
    {
      description: `${name} exists`,
      sql: `SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE name = '${name}')`,
    },
  ],
  ...overrides,
});

/** Holds only once the first migration is recorded: a ledger entry for it, and the signature at its end. */
const FIRST_IS_RECORDED = {
  description: 'the first migration is recorded',
  sql: `SELECT (SELECT COUNT(*) FROM prisma_ledger WHERE space = '${LEDGER_TEST_SPACE_ID}') = 1 AND EXISTS (SELECT 1 FROM prisma_signatures WHERE space = '${LEDGER_TEST_SPACE_ID}' AND core_hash = '${MIDDLE}')`,
};

describe('SqliteMigrationRunner, a run of several migrations', () => {
  let testDb: TestDatabase;
  let driver: TestDatabase['driver'];

  beforeEach(async () => {
    testDb = await createTestDatabase();
    driver = testDb.driver;
    await signAtStart();
  });

  afterEach(() => testDb.cleanup());

  const signAtStart = () =>
    familyInstance.initSignature({
      driver,
      space: LEDGER_TEST_SPACE_ID,
      destination: { storageHash: START, profileHash: 'p', invariants: ['before'] },
    });

  const run = (operations: readonly Operation[], contracts = [START, MIDDLE, DESTINATION]) => {
    const migrationEdges: AggregateMigrationEdgeRef[] = operations.map((_, index) => ({
      migrationHash: `hash-${index + 1}`,
      dirName: `00${index + 1}`,
      from: contracts[index] ?? '',
      to: contracts[index + 1] ?? '',
      operationCount: 1,
    }));
    const destinationContract = {
      ...contract,
      storage: new SqlStorage({
        storageHash: coreHash(contracts.at(-1) ?? ''),
        namespaces: {},
      }),
    };
    const plan = createMigrationPlan<SqlitePlanTargetDetails>({
      targetId: 'sqlite',
      spaceId: LEDGER_TEST_SPACE_ID,
      origin: { storageHash: START },
      destination: { storageHash: contracts.at(-1) ?? '' },
      operations,
      providedInvariants: ['a-made', 'b-made'],
    });
    return sqliteTargetDescriptor.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: LEDGER_TEST_SPACE_ID,
          plan,
          driver,
          destinationContract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents,
          migrationEdges,
        },
      ],
    });
  };

  const state = async () => {
    const signature = await driver.query<{ core_hash: string; invariants: string }>(
      `SELECT core_hash, invariants FROM prisma_signatures WHERE space = '${LEDGER_TEST_SPACE_ID}'`,
    );
    const ledger = await driver.query<{ migration_name: string; destination_core_hash: string }>(
      `SELECT migration_name, destination_core_hash FROM prisma_ledger WHERE space = '${LEDGER_TEST_SPACE_ID}' ORDER BY id`,
    );
    const tables = await driver.query<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('a', 'b') ORDER BY 1`,
    );
    return {
      signature: signature.rows.map((row) => ({
        contract: row.core_hash,
        invariants: JSON.parse(row.invariants),
      })),
      ledger: ledger.rows.map((row) => [row.migration_name, row.destination_core_hash]),
      tables: tables.rows.map(({ name }) => name),
    };
  };

  it('records each one before the next begins, and ends with one ledger entry for each and all invariants', async () => {
    const result = await run([
      createTable('a'),
      createTable('b', { precheck: [FIRST_IS_RECORDED] }),
    ]);

    expect(result).toMatchObject({ ok: true });
    expect(await state()).toEqual({
      signature: [{ contract: DESTINATION, invariants: ['a-made', 'b-made', 'before'] }],
      ledger: [
        ['001', MIDDLE],
        ['002', DESTINATION],
      ],
      tables: ['a', 'b'],
    });
  });

  it('leaves signature, ledger and schema as they were when the second one fails', async () => {
    const before = await state();

    const result = await run([
      createTable('a'),
      createTable('b', {
        precheck: [FIRST_IS_RECORDED],
        execute: [{ description: 'fail', sql: 'CREATE TABLE a (id INTEGER)' }],
      }),
    ]);

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      meta: { operationId: 'table.b', databaseUnchanged: true },
    });
    expect(await state()).toEqual(before);
  });

  it('records migrations that start and end at one contract only once an operation of the run has changed something', async () => {
    const operations = [createTable('a'), createTable('b')];
    const sameContract = [START, START, START];
    expect(await run(operations, sameContract)).toMatchObject({ ok: true });
    const recorded = await state();
    expect(recorded.ledger).toEqual([
      ['001', START],
      ['002', START],
    ]);

    expect(await run(operations, sameContract)).toMatchObject({ ok: true });
    expect(await state()).toEqual(recorded);

    await driver.query('DROP TABLE b');
    expect(await run(operations, sameContract)).toMatchObject({ ok: true });
    expect((await state()).ledger).toEqual([...recorded.ledger, ['001', START], ['002', START]]);
  });
});
