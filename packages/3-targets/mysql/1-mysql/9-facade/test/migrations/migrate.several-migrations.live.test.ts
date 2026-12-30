import type { MysqlControlDriver } from '@internal/driver-mysql/control';
import mysqlDriver from '@internal/driver-mysql/control';
import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import sql from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import type { MigrationRunnerResult } from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import mysql, { type MysqlPlanTargetDetails } from '@internal/target-mysql/control';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import {
  defineContract,
  mysql8_4,
  mysqlDriver as mysqlDriverCapabilities,
} from '../../src/exports/contract-builder';
import { frameworkComponents } from '../example-contract';
import { applyPrismaContractSpace, controlStack, EVERY_CLASS } from './planner-harness';

const START = 'start';
const contract = defineContract(
  { requiredCapabilities: [...mysql8_4, ...mysqlDriverCapabilities] },
  ({ field, model, type }) => ({
    models: {
      A: model('A', {
        fields: { id: field.column(type.Int()).id(), slug: field.column(type.Int()) },
      }).sql({ table: 'a' }),
    },
  }),
);
const END = contract.storage.storageHash;

type Operation = SqlMigrationPlanOperation<MysqlPlanTargetDetails>;
type Migration = readonly [name: string, operations: readonly Operation[]];

const table = (name: string, holds: '> 0' | '= 0') => ({
  description: `the number of tables ${name} is ${holds}`,
  sql: `SELECT COUNT(*) ${holds} FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${name}'`,
});

const operation = (id: string, parts: Partial<Operation>): Operation => ({
  id,
  label: id,
  operationClass: 'additive',
  target: { id: 'mysql', details: { objectType: 'table', name: 'a' } },
  precheck: [],
  execute: [],
  postcheck: [],
  ...parts,
});

const createA = operation('table.a', {
  invariantId: 'a-made',
  precheck: [table('a', '= 0')],
  execute: [{ description: 'create a', sql: 'CREATE TABLE a (id INT PRIMARY KEY)' }],
  postcheck: [table('a', '> 0')],
});
const dropA = operation('dropTable.a', {
  operationClass: 'destructive',
  invariantId: 'a-dropped',
  execute: [{ description: 'drop a', sql: 'DROP TABLE a' }],
  postcheck: [table('a', '= 0')],
});
const dropB = operation('dropTable.b', {
  operationClass: 'destructive',
  precheck: [table('b', '> 0')],
  execute: [{ description: 'drop b', sql: 'DROP TABLE b' }],
});
const renameB = operation('renameTable.b', {
  operationClass: 'widening',
  precheck: [table('b', '> 0'), table('a', '= 0')],
  execute: [{ description: 'rename b', sql: 'RENAME TABLE b TO a' }],
  postcheck: [table('a', '> 0'), table('b', '= 0')],
});
const uniqueSlug = operation('unique.a.a_slug_key', {
  operationClass: 'widening',
  execute: [{ description: 'add a_slug_key', sql: 'ALTER TABLE a ADD UNIQUE a_slug_key (slug)' }],
  postcheck: [
    {
      description: 'a_slug_key exists',
      sql: "SELECT COUNT(*) > 0 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'a_slug_key'",
    },
  ],
});

const B_WITH_DUPLICATE = [
  'CREATE TABLE b (id INT PRIMARY KEY, slug INT NOT NULL)',
  'INSERT INTO b VALUES (1, 10), (2, 20), (3, 20)',
];

interface Database {
  readonly driver: MysqlControlDriver;
  run(migrations: readonly Migration[]): Promise<MigrationRunnerResult>;
  state(): Promise<unknown>;
  rowsOfA(): Promise<number>;
  /** Signs the application's space with the contract, as `db sign` does once the schema matches. */
  sign(): Promise<readonly string[]>;
}

/** A database that `setup` fills, signed at `signedAt`, or without a signature for `null`. `run` applies migrations planned from there. */
async function withDatabase(
  signedAt: string | null,
  setup: readonly string[],
  fn: (database: Database) => Promise<void>,
): Promise<void> {
  await withMysqlDatabase(async ({ url }) => {
    const driver = await mysqlDriver.create(url);
    try {
      const family = sql.create(controlStack);
      await applyPrismaContractSpace(driver, family);
      for (const statement of setup) await driver.query(statement);
      if (signedAt !== null) {
        await family.initSignature({
          driver,
          space: 'app',
          destination: { storageHash: signedAt, profileHash: 'p', invariants: ['before'] },
        });
      }
      await fn({
        driver,
        run: (migrations) => {
          const contractAfter = (index: number) =>
            index === migrations.length ? END : `after-${index}`;
          const migrationEdges: AggregateMigrationEdgeRef[] = migrations.map(
            ([dirName, operations], index) => ({
              dirName,
              migrationHash: `hash-${dirName}`,
              from: index === 0 ? (signedAt ?? '') : contractAfter(index),
              to: contractAfter(index + 1),
              operationCount: operations.length,
            }),
          );
          const plan = createMigrationPlan<MysqlPlanTargetDetails>({
            targetId: 'mysql',
            spaceId: 'app',
            origin: signedAt === null ? null : { storageHash: signedAt },
            destination: { storageHash: END },
            operations: migrations.flatMap(([, operations]) => operations),
            providedInvariants: [],
          });
          return mysql.migrations.createRunner(family).execute({
            driver,
            perSpaceOptions: [
              {
                space: 'app',
                plan,
                driver,
                destinationContract: contract,
                policy: EVERY_CLASS,
                frameworkComponents,
                strictVerification: false,
                migrationEdges,
              },
            ],
          });
        },
        state: async () => {
          const signature = await family.readSignature({ driver, space: 'app' });
          const ledger = await driver.query<{ migration_name: string }>(
            "SELECT migration_name FROM prisma_ledger WHERE space = 'app' ORDER BY id",
          );
          const tables = await driver.query<{ name: string }>(
            "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME NOT LIKE 'prisma%' ORDER BY 1",
          );
          return {
            signature:
              signature === null
                ? null
                : { contract: signature.storageHash, invariants: signature.invariants },
            ledger: ledger.rows.map((row) => row.migration_name),
            tables: tables.rows.map(({ name }) => name),
          };
        },
        sign: async () => {
          const signature = await family.readSignature({ driver, space: 'app' });
          const { outcomes } = await family.signSpaces({
            driver,
            spaces: [{ space: 'app', contract, expected: signature }],
          });
          return outcomes.map(({ status }) => status);
        },
        rowsOfA: async () => (await driver.query('SELECT id FROM a')).rows.length,
      });
    } finally {
      await driver.close();
    }
  });
}

describe('a run of several migrations on MySQL', { timeout: timeouts.databaseOperation }, () => {
  it('records each finished migration, so a run that stops leaves only the one that stopped', async () => {
    const setup = ['CREATE TABLE a (id INT PRIMARY KEY)', ...B_WITH_DUPLICATE];
    await withDatabase(START, setup, async ({ run, state, rowsOfA }) => {
      const result = await run([
        ['drop_a', [dropA]],
        ['rename_b', [renameB]],
        ['unique_slug', [uniqueSlug]],
      ]);

      expect(result.ok ? undefined : result.failure).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        meta: { databaseUnchanged: false },
      });
      expect(await state()).toEqual({
        signature: { contract: 'after-2', invariants: ['a-dropped', 'before'] },
        ledger: ['drop_a', 'rename_b'],
        tables: ['a'],
      });
      expect(await rowsOfA()).toBe(3);
    });
  });

  it('writes the ledger entry and the signature of a migration together or not at all, and the next run finds its operations done', async () => {
    const setup = [
      'CREATE TABLE a (id INT PRIMARY KEY)',
      ...B_WITH_DUPLICATE,
      'DELETE FROM b WHERE id = 3',
    ];
    await withDatabase(START, setup, async ({ driver, run, state, rowsOfA }) => {
      const migrations: Migration[] = [
        ['drop_a', [dropA]],
        ['rename_b', [renameB, uniqueSlug]],
      ];
      await driver.query(
        "CREATE TRIGGER refuse BEFORE UPDATE ON prisma_signatures FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'refused'",
      );
      expect((await run(migrations)).ok).toBe(false);
      expect(await state()).toEqual({
        signature: { contract: START, invariants: ['before'] },
        ledger: [],
        tables: ['b'],
      });

      await driver.query('DROP TRIGGER refuse');
      expect((await run(migrations)).ok).toBe(true);
      expect(await state()).toEqual({
        signature: { contract: END, invariants: ['a-dropped', 'before'] },
        ledger: ['drop_a', 'rename_b'],
        tables: ['a'],
      });
      expect(await rowsOfA()).toBe(2);
    });
  });

  it('refuses a run planned before another one signed the database', async () => {
    await withDatabase(null, B_WITH_DUPLICATE, async ({ run, state, rowsOfA }) => {
      const migrations: Migration[] = [
        ['make_a', [createA]],
        ['drop_a', [dropA]],
        ['rename_b', [renameB]],
        ['unique_slug', [uniqueSlug]],
      ];
      expect((await run(migrations)).ok).toBe(false);
      const stopped = await state();

      const second = await run(migrations);
      expect(second.ok ? undefined : second.failure).toMatchObject({
        code: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        meta: { signature: { storageHash: 'after-3' }, databaseUnchanged: true },
      });
      expect(await state()).toEqual(stopped);
      expect(await rowsOfA()).toBe(3);
    });
  });

  it('leaves a database without a signature unsigned while it only checks, and records what it found done before the first statement', async () => {
    const setup = [
      'CREATE TABLE a (id INT PRIMARY KEY, slug INT NOT NULL)',
      'INSERT INTO a VALUES (1, 1), (2, 1)',
    ];
    await withDatabase(null, setup, async ({ run, state, sign }) => {
      const stoppedAtACheck = await run([
        ['make_a', [createA]],
        ['drop_b', [dropB]],
      ]);
      expect(stoppedAtACheck.ok).toBe(false);
      expect(await state()).toEqual({ signature: null, ledger: [], tables: ['a'] });

      const refusedByTheServer = await run([
        ['make_a', [createA]],
        ['unique_slug', [uniqueSlug]],
      ]);
      expect(refusedByTheServer.ok).toBe(false);
      expect(await state()).toEqual({
        signature: { contract: 'after-1', invariants: ['a-made'] },
        ledger: ['make_a'],
        tables: ['a'],
      });
      expect(await sign()).toEqual(['updated']);
    });
  });
});
