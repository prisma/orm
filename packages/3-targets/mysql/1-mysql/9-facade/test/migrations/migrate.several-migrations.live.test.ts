import type { MysqlControlDriver } from '@internal/driver-mysql/control';
import mysqlDriver from '@internal/driver-mysql/control';
import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import sql from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import type { MigrationRunnerResult } from '@internal/framework-components/control';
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
/** A migration from the contract named `from`, `null` for the empty one. The last one ends at the contract. */
interface Migration {
  readonly name: string;
  readonly from: string | null;
  readonly operation: Operation;
}

const table = (name: string, holds: '> 0' | '= 0') => ({
  description: `the number of tables ${name} is ${holds}`,
  sql: `SELECT COUNT(*) ${holds} FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${name}'`,
});

const operation = (
  id: string,
  sql: string,
  checks: Pick<Partial<Operation>, 'precheck' | 'postcheck' | 'invariantId'>,
): Operation => ({
  id,
  label: id,
  operationClass: 'destructive',
  target: { id: 'mysql', details: { objectType: 'table', name: 'a' } },
  precheck: [],
  execute: [{ description: id, sql }],
  postcheck: [],
  ...checks,
});

const createA: Migration = {
  name: 'create_a',
  from: null,
  operation: operation('create.a', 'CREATE TABLE a (id INT PRIMARY KEY)', {
    precheck: [table('a', '= 0')],
    postcheck: [table('a', '> 0')],
    invariantId: 'a-created',
  }),
};
const dropA: Migration = {
  name: 'drop_a',
  from: 'with-a',
  operation: operation('drop.a', 'DROP TABLE a', {
    postcheck: [table('a', '= 0')],
    invariantId: 'a-dropped',
  }),
};
const renameB: Migration = {
  name: 'rename_b',
  from: 'without-a',
  operation: operation('rename.b', 'RENAME TABLE b TO a', {
    precheck: [table('b', '> 0'), table('a', '= 0')],
    postcheck: [table('a', '> 0'), table('b', '= 0')],
  }),
};
const uniqueSlug: Migration = {
  name: 'unique_slug',
  from: 'renamed',
  operation: operation('unique.a', 'ALTER TABLE a ADD UNIQUE a_slug_key (slug)', {
    postcheck: [
      {
        description: 'a_slug_key exists',
        sql: "SELECT COUNT(*) > 0 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'a_slug_key'",
      },
    ],
  }),
};

/** Table `b` has a value twice that is to become unique, so `unique_slug` fails until one of the two is changed. */
const B_WITH_DUPLICATE = [
  'CREATE TABLE b (id INT PRIMARY KEY, slug INT NOT NULL)',
  'INSERT INTO b VALUES (1, 10), (2, 20), (3, 20)',
];
const REPAIR = 'UPDATE a SET slug = 30 WHERE id = 3';

interface Database {
  readonly driver: MysqlControlDriver;
  /** Runs `migrations`, planned from the start of the first one. `extension` runs before them, in a contract space of its own. */
  run(
    migrations: readonly Migration[],
    extension?: readonly Migration[],
  ): Promise<MigrationRunnerResult>;
  /** The contract and the invariants the space is signed with, and the names of the migrations in its ledger. */
  recorded(space?: string): Promise<unknown>;
  idsOfA(): Promise<readonly number[]>;
}

/** A database filled by `setup`, signed at `signedAt`, or without a signature for `null`. */
async function withDatabase(
  signedAt: string | null,
  setup: readonly string[],
  test: (database: Database) => Promise<void>,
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
          destination: { storageHash: signedAt, profileHash: 'p', invariants: [] },
        });
      }
      const optionsOf = (space: string, migrations: readonly Migration[]) => {
        const from = migrations[0]?.from ?? null;
        const operations = migrations.map((migration) => migration.operation);
        return {
          space,
          plan: createMigrationPlan<MysqlPlanTargetDetails>({
            targetId: 'mysql',
            spaceId: space,
            origin: from === null ? null : { storageHash: from },
            destination: { storageHash: END },
            operations,
            providedInvariants: operations.flatMap(({ invariantId }) => invariantId ?? []),
          }),
          driver,
          destinationContract: contract,
          policy: EVERY_CLASS,
          frameworkComponents,
          strictVerification: false,
          migrationEdges: migrations.map(({ name, from }, index) => ({
            dirName: name,
            migrationHash: `hash-${name}`,
            from: from ?? '',
            to: migrations[index + 1]?.from ?? END,
            operationCount: 1,
          })),
        };
      };
      await test({
        driver,
        run: (migrations, extension) =>
          mysql.migrations.createRunner(family).execute({
            driver,
            perSpaceOptions: [
              ...(extension === undefined ? [] : [optionsOf('audit', extension)]),
              optionsOf('app', migrations),
            ],
          }),
        recorded: async (space = 'app') => {
          const signature = await family.readSignature({ driver, space });
          const { rows } = await driver.query<{ name: string }>(
            'SELECT migration_name AS name FROM prisma_ledger WHERE space = ? ORDER BY id',
            [space],
          );
          return {
            contract: signature?.storageHash,
            invariants: signature?.invariants,
            ledger: rows.map(({ name }) => name),
          };
        },
        idsOfA: async () =>
          (await driver.query('SELECT id FROM a ORDER BY id')).rows.map(({ id }) => Number(id)),
      });
    } finally {
      await driver.close();
    }
  });
}

const failureOf = (result: MigrationRunnerResult) => (result.ok ? undefined : result.failure);

describe('several migrations in one run on MySQL', { timeout: timeouts.databaseOperation }, () => {
  it('starts at the migration that was interrupted, and keeps the rows of the finished ones', async () => {
    const setup = ['CREATE TABLE a (id INT PRIMARY KEY)', ...B_WITH_DUPLICATE];
    await withDatabase('with-a', setup, async ({ driver, run, recorded, idsOfA }) => {
      expect(failureOf(await run([dropA, renameB, uniqueSlug]))).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        why: expect.stringContaining('so the next run starts at migration "unique_slug"'),
        meta: { databaseUnchanged: false },
      });
      expect(await recorded()).toEqual({
        contract: 'renamed',
        invariants: ['a-dropped'],
        ledger: ['drop_a', 'rename_b'],
      });

      await driver.query(REPAIR);
      (await run([uniqueSlug])).assertOk();

      expect(await recorded()).toEqual({
        contract: END,
        invariants: ['a-dropped'],
        ledger: ['drop_a', 'rename_b', 'unique_slug'],
      });
      expect(await idsOfA()).toEqual([1, 2, 3]);
    });
  });

  it('refuses a run that was planned before another one signed the database', async () => {
    await withDatabase(null, B_WITH_DUPLICATE, async ({ run, recorded, idsOfA }) => {
      const planned = [createA, dropA, renameB, uniqueSlug];
      expect(failureOf(await run(planned))?.code).toBe('MIGRATION.EXECUTION_FAILED');
      const interrupted = await recorded();

      expect(failureOf(await run(planned))).toMatchObject({
        code: 'MIGRATION.CONCURRENT_CHANGE',
        meta: { foundStorageHash: 'renamed', databaseUnchanged: true },
      });

      expect(await recorded()).toEqual(interrupted);
      expect(interrupted).toMatchObject({
        contract: 'renamed',
        ledger: ['create_a', 'drop_a', 'rename_b'],
      });
      expect(await idsOfA()).toEqual([1, 2, 3]);
    });
  });

  it('keeps no ledger entry when the signature can not be written, not even after the next commit', async () => {
    const setup = [
      'CREATE TABLE a (id INT PRIMARY KEY)',
      ...B_WITH_DUPLICATE,
      "CREATE TRIGGER refuse BEFORE UPDATE ON prisma_signatures FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'refused'",
    ];
    await withDatabase('with-a', setup, async ({ driver, run, recorded }) => {
      expect(failureOf(await run([dropA, renameB]))?.why).toContain(
        'Migration "drop_a" could not be recorded, so the next run starts at migration "drop_a" again.',
      );
      await driver.query('DROP TRIGGER refuse');

      expect(await recorded()).toEqual({ contract: 'with-a', invariants: [], ledger: [] });
      (await run([dropA, renameB])).assertOk();
      expect(await recorded()).toMatchObject({ contract: END, ledger: ['drop_a', 'rename_b'] });
    });
  });

  it('records the migrations of an extension, too, when one of them fails', async () => {
    const setup = ['CREATE TABLE a (id INT PRIMARY KEY)', ...B_WITH_DUPLICATE];
    await withDatabase(null, setup, async ({ run, recorded }) => {
      const extension = [{ ...dropA, from: null }, renameB, uniqueSlug];

      expect(failureOf(await run([createA], extension))?.meta.failingSpace).toBe('audit');

      expect(await recorded('audit')).toMatchObject({
        contract: 'renamed',
        ledger: ['drop_a', 'rename_b'],
      });
      expect(await recorded()).toMatchObject({ contract: undefined, ledger: [] });
    });
  });

  it('leaves a database that is ahead of its migrations without a signature while nothing had to run', async () => {
    const setup = ['CREATE TABLE a (id INT PRIMARY KEY, slug INT NOT NULL)'];
    await withDatabase(null, setup, async ({ run, recorded }) => {
      const needsB: Migration = {
        name: 'copy_b',
        from: 'with-a',
        operation: operation('copy.b', 'CREATE TABLE c LIKE b', {
          precheck: [table('b', '> 0')],
          postcheck: [table('c', '> 0')],
        }),
      };

      expect(failureOf(await run([createA, needsB]))).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: { failedCheck: { operationId: 'copy.b' }, databaseUnchanged: true },
      });

      expect(await recorded()).toMatchObject({ contract: undefined, ledger: [] });
    });
  });
});
