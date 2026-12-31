import mariadbAdapter from '@internal/adapter-mariadb/control';
import type { Contract } from '@internal/contract/types';
import mariadbDriver from '@internal/driver-mariadb/control';
import sql, { type SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import {
  createControlStack,
  isPrismaContractSpace,
  type MigrationOperationPolicy,
  type MigrationPlan,
  type MigrationRunnerResult,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import mariadb from '@internal/target-mariadb/control';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import {
  defineContract,
  mariadb10_11,
  mariadbDriver as mariadbDriverCapabilities,
} from '../src/exports/contract-builder';
import { emitFixture } from './emit';

/** A table with one key on a `Bytes`, a `Json` or a `String(storage: text)` field, as `key` says. */
function contractWithKeyOn(key: 'bytes' | 'json' | 'text', kind: 'id' | 'unique') {
  return defineContract(
    { requiredCapabilities: [...mariadb10_11, ...mariadbDriverCapabilities] },
    ({ field, model, type }) => {
      const column = {
        bytes: () => field.column(type.Bytes()),
        json: () => field.column(type.Json()),
        text: () => field.column(type.String({ storage: 'text' })),
      }[key]();
      return {
        models: {
          Keyed: model('Keyed', {
            fields:
              kind === 'id'
                ? { key: column.id() }
                : { id: field.column(type.Int()).id(), key: column.unique() },
          }),
        },
      };
    },
  );
}

const SERVER = 'MARIADB_URL';
const frameworkComponents = [mariadb, mariadbAdapter];
const controlStack = createControlStack({
  family: sql,
  target: mariadb,
  adapter: mariadbAdapter,
  driver: mariadbDriver,
});
const EVERY_CLASS: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

/** Brings the `_prisma` space up to date, as every command that changes the database does first, so Prisma's own tables exist before a test runs the runner directly. */
async function applyPrismaContractSpace(
  driver: SqlControlDriverInstance<'mariadb'>,
  family: SqlControlFamilyInstance,
): Promise<void> {
  if (mariadb.contractSpace === undefined)
    throw new Error('The MariaDB target carries no _prisma space.');
  (
    await applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace: mariadb.contractSpace,
      driver,
      familyInstance: family,
      migrations: mariadb.migrations,
      frameworkComponents,
    })
  ).assertOk();
}

async function withDriver<T>(
  url: string,
  fn: (driver: SqlControlDriverInstance<'mariadb'>, family: SqlControlFamilyInstance) => Promise<T>,
): Promise<T> {
  const driver = await mariadbDriver.create(url, {
    sessionSettings: mariadb.sessionSettings ?? {},
  });
  try {
    const family = sql.create(controlStack);
    await applyPrismaContractSpace(driver, family);
    return await fn(driver, family);
  } finally {
    await driver.close();
  }
}

async function plan(
  driver: SqlControlDriverInstance<'mariadb'>,
  family: SqlControlFamilyInstance,
  contract: Contract<SqlStorage>,
): Promise<MigrationPlan> {
  const result = mariadb.migrations.createPlanner(mariadbAdapter.create(controlStack)).plan({
    contract,
    schema: await family.introspect({ driver, contract }),
    policy: EVERY_CLASS,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents,
    spaceId: 'app',
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result.plan;
}

function apply(
  family: SqlControlFamilyInstance,
  driver: SqlControlDriverInstance<'mariadb'>,
  migration: MigrationPlan,
  contract: Contract<SqlStorage>,
): Promise<MigrationRunnerResult> {
  return mariadb.migrations.createRunner(family).execute({
    driver,
    perSpaceOptions: [
      {
        space: 'app',
        plan: migration,
        driver,
        destinationContract: contract,
        policy: EVERY_CLASS,
        frameworkComponents,
        strictVerification: false,
        migrationEdges: [
          buildFabricatedMigrationEdge({
            currentSignatureStorageHash: undefined,
            destinationStorageHash: migration.destination.storageHash,
            operationCount: migration.operations.length,
          }),
        ],
      },
    ],
  });
}

async function signatureHashes(
  family: SqlControlFamilyInstance,
  driver: SqlControlDriverInstance<'mariadb'>,
) {
  const signatures = await family.readAllSignatures({ driver });
  return Object.fromEntries(
    [...signatures]
      .filter(([space]) => !isPrismaContractSpace(space))
      .map(([space, signature]) => [space, signature.storageHash]),
  );
}

describe('migrating a MariaDB database', { timeout: timeouts.databaseOperation }, () => {
  it.for([
    ['the example contract', 'example'],
    ['a contract with literal and function defaults', 'defaults'],
    ['a column of each scalar convenience type with its default', 'scalar-types'],
    ['the empty and edge defaults of bytes, text and JSON', 'edge-defaults'],
  ] as const)(
    'applies %s, which then verifies strictly, plans nothing more and signs as unchanged',
    async ([, fixture]) => {
      const { contract } = await emitFixture(fixture);
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver, family) => {
            const applied = await apply(
              family,
              driver,
              await plan(driver, family, contract),
              contract,
            );
            if (!applied.ok) throw applied.failure;
            const verified = family.verifySchema({
              contract,
              schema: await family.introspect({ driver, contract }),
              strict: true,
              frameworkComponents,
            });
            const again = await plan(driver, family, contract);
            const { outcomes: signed } = await family.signSpaces({
              driver,
              spaces: [
                {
                  space: 'app',
                  contract,
                  expected: {
                    storageHash: contract.storage.storageHash,
                    profileHash: contract.profileHash ?? contract.storage.storageHash,
                  },
                },
              ],
            });
            expect({
              verified: verified.ok ? true : verified,
              planAgain: again.operations.length,
              signatures: await signatureHashes(family, driver),
              signed: signed.map(({ status }) => status),
            }).toEqual({
              verified: true,
              planAgain: 0,
              signatures: { app: contract.storage.storageHash },
              signed: ['unchanged'],
            });
          }),
        SERVER,
      );
    },
  );

  it('applies the empty and edge defaults, whose reading a row inserted with only its key then holds', async () => {
    const { contract } = await emitFixture('edge-defaults');
    await withMysqlDatabase(
      ({ url }) =>
        withDriver(url, async (driver, family) => {
          const applied = await apply(
            family,
            driver,
            await plan(driver, family, contract),
            contract,
          );
          if (!applied.ok) throw applied.failure;
          await driver.query('INSERT INTO `Edge` (`id`) VALUES (1)');
          const { rows } = await driver.query<Record<string, unknown>>(
            'SELECT HEX(`noBytes`) AS noBytes, HEX(`bytes`) AS bytes, `blank`, `accented`, `jsonNull`, `jsonString`, `jsonArray`, `jsonObject`, `jsonAccented`, CAST(`zero` AS CHAR) AS zero, CAST(`whole` AS CHAR) AS whole, CAST(`wholeText` AS CHAR) AS wholeText, CAST(`wholeNumber` AS CHAR) AS wholeNumber, CAST(`zeroText` AS CHAR) AS zeroText, `off` FROM `Edge`',
          );
          expect(rows[0]).toEqual({
            noBytes: '',
            bytes: 'C3A900FF',
            blank: '',
            accented: 'é€',
            jsonNull: 'null',
            jsonString: '""',
            jsonArray: '[]',
            jsonObject: '{}',
            jsonAccented: '{"k":"é€"}',
            zero: '0.00',
            whole: '-12',
            wholeText: '12',
            wholeNumber: '12',
            zeroText: '0',
            off: '0',
          });
        }),
      SERVER,
    );
  });

  it.for([
    ['bytes', 'id', false],
    ['bytes', 'unique', true],
    ['text', 'id', false],
    ['text', 'unique', true],
    ['json', 'id', false],
    ['json', 'unique', true],
  ] as const)(
    'applies a key on a %s field, @%s, only where the scalar type reference says MariaDB accepts it (%s)',
    async ([key, kind, accepted]) => {
      const contract = contractWithKeyOn(key, kind);
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver, family) => {
            const applied = await apply(
              family,
              driver,
              await plan(driver, family, contract),
              contract,
            );
            expect(applied.ok ? 'applied' : applied.failure).toEqual(
              accepted
                ? 'applied'
                : expect.objectContaining({
                    code: 'MIGRATION.EXECUTION_FAILED',
                    why: expect.stringContaining(
                      "BLOB/TEXT column 'key' used in key specification without a key length",
                    ),
                  }),
            );
          }),
        SERVER,
      );
    },
  );

  it('signs a database made by hand, creating the signature table first', async () => {
    const { contract } = await emitFixture('defaults');
    await withMysqlDatabase(
      ({ url }) =>
        withDriver(url, async (driver, family) => {
          await driver.query(`CREATE TABLE \`Item\` (
            \`id\` int(11) NOT NULL,
            \`label\` varchar(191) NOT NULL DEFAULT 'it''s',
            \`count\` int(11) NOT NULL DEFAULT 0,
            \`total\` bigint(20) NOT NULL DEFAULT 10,
            \`role\` enum('USER','ADMIN') NOT NULL DEFAULT 'USER',
            \`nickname\` varchar(191) DEFAULT NULL,
            \`createdAt\` datetime(3) NOT NULL DEFAULT current_timestamp(3),
            \`day\` date NOT NULL DEFAULT curdate(),
            PRIMARY KEY (\`id\`)
          )`);
          const { outcomes: signed } = await family.signSpaces({
            driver,
            spaces: [{ space: 'app', contract, expected: null }],
          });
          expect({
            signed: signed.map(({ status }) => status),
            signatures: await signatureHashes(family, driver),
          }).toEqual({ signed: ['created'], signatures: { app: contract.storage.storageHash } });
        }),
      SERVER,
    );
  });

  it('applies a bare Decimal @default(1.50), which verifies strictly and plans nothing more, and reports a default that really differs', async () => {
    const { contract } = await emitFixture('big-number-defaults');
    await withMysqlDatabase(
      ({ url }) =>
        withDriver(url, async (driver, family) => {
          const applied = await apply(
            family,
            driver,
            await plan(driver, family, contract),
            contract,
          );
          if (!applied.ok) throw applied.failure;
          const verify = async () =>
            family.verifySchema({
              contract,
              schema: await family.introspect({ driver, contract }),
              strict: true,
              frameworkComponents,
            });
          const verified = await verify();
          const again = await plan(driver, family, contract);
          const { rows } = await driver.query<{ COLUMN_NAME: string; COLUMN_DEFAULT: string }>(
            "SELECT COLUMN_NAME, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Price' AND COLUMN_NAME <> 'id' ORDER BY COLUMN_NAME",
          );
          await driver.query('ALTER TABLE `Price` ALTER COLUMN `bare` SET DEFAULT 1.6');
          const changed = await verify();
          const planChanged = mariadb.migrations
            .createPlanner(mariadbAdapter.create(controlStack))
            .plan({
              contract,
              schema: await family.introspect({ driver, contract }),
              policy: EVERY_CLASS,
              fromContract: null,
              origin: null,
              statements: [],
              frameworkComponents,
              spaceId: 'app',
              snapshotsImportPath: '../../snapshots',
            });
          expect({
            verified: verified.ok ? true : verified,
            planAgain: again.operations.length,
            stored: rows,
            changedOk: changed.ok,
            changedIssues: JSON.stringify(changed).includes('column:bare'),
            changedScaledIssue: JSON.stringify(changed).includes('column:scaled'),
            planAfterChange:
              planChanged.kind === 'success'
                ? planChanged.plan.operations.length
                : planChanged.conflicts.map(({ kind, summary }) => ({ kind, summary })),
          }).toEqual({
            verified: true,
            planAgain: 0,
            stored: [
              { COLUMN_NAME: 'bare', COLUMN_DEFAULT: `1.5${'0'.repeat(29)}` },
              { COLUMN_NAME: 'scaled', COLUMN_DEFAULT: '1.50' },
            ],
            changedOk: false,
            changedIssues: true,
            changedScaledIssue: false,
            planAfterChange: [
              {
                kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
                summary:
                  "Changing a column's default is not yet supported by the migration planner (Price)",
              },
            ],
          });
        }),
      SERVER,
    );
  });

  it('starts at the migration that was interrupted, and refuses a run that was planned before the database was signed', async () => {
    const contract = defineContract(
      { requiredCapabilities: [...mariadb10_11, ...mariadbDriverCapabilities] },
      ({ field, model, type }) => ({
        models: {
          A: model('A', {
            fields: { id: field.column(type.Int()).id(), slug: field.column(type.Int()) },
          }).sql({ table: 'a' }),
        },
      }),
    );
    const end = contract.storage.storageHash;
    const table = (name: string, holds: '> 0' | '= 0') => ({
      description: `the number of tables ${name} is ${holds}`,
      sql: `SELECT COUNT(*) ${holds} FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${name}'`,
    });
    const operation = (id: string, sql: string, postcheck: ReturnType<typeof table>[]) => ({
      id,
      label: id,
      operationClass: 'destructive' as const,
      target: { id: 'mariadb', details: { objectType: 'table' as const, name: 'a' } },
      precheck: [],
      execute: [{ description: id, sql }],
      postcheck,
    });
    const migrations = [
      ['drop_a', operation('dropTable.a', 'DROP TABLE a', [table('a', '= 0')])],
      [
        'rename_b',
        operation('renameTable.b', 'RENAME TABLE b TO a', [table('a', '> 0'), table('b', '= 0')]),
      ],
      ['unique_slug', operation('unique.a', 'ALTER TABLE a ADD UNIQUE a_slug_key (slug)', [])],
    ] as const;
    const hashes = ['', 'after-1', 'after-2', end];
    await withMysqlDatabase(
      ({ url }) =>
        withDriver(url, async (driver, family) => {
          for (const statement of [
            'CREATE TABLE a (id INT PRIMARY KEY)',
            'CREATE TABLE b (id INT PRIMARY KEY, slug INT NOT NULL)',
            'INSERT INTO b VALUES (1, 10), (2, 20), (3, 20)',
          ]) {
            await driver.query(statement);
          }
          const runFrom = (start: number) =>
            mariadb.migrations.createRunner(family).execute({
              driver,
              perSpaceOptions: [
                {
                  space: 'app',
                  plan: createMigrationPlan({
                    targetId: 'mariadb',
                    spaceId: 'app',
                    origin: start === 0 ? null : { storageHash: hashes[start] ?? '' },
                    destination: { storageHash: end },
                    operations: migrations.slice(start).map(([, planned]) => planned),
                    providedInvariants: [],
                  }),
                  driver,
                  destinationContract: contract,
                  policy: EVERY_CLASS,
                  frameworkComponents,
                  strictVerification: false,
                  migrationEdges: migrations.slice(start).map(([dirName], index) => ({
                    dirName,
                    migrationHash: dirName,
                    from: hashes[start + index] ?? '',
                    to: hashes[start + index + 1] ?? '',
                    operationCount: 1,
                  })),
                },
              ],
            });

          const recorded = async () => {
            const ledger = await driver.query<{ name: string }>(
              "SELECT migration_name AS name FROM prisma_ledger WHERE space = 'app' ORDER BY id",
            );
            return {
              signatures: await signatureHashes(family, driver),
              ledger: ledger.rows.map(({ name }) => name),
              rows: (await driver.query('SELECT id FROM a')).rows.length,
            };
          };
          const codeOf = (result: MigrationRunnerResult) =>
            result.ok ? undefined : result.failure.code;
          const interrupted = {
            signatures: { app: 'after-2' },
            ledger: ['drop_a', 'rename_b'],
            rows: 3,
          };

          expect(codeOf(await runFrom(0))).toBe('MIGRATION.EXECUTION_FAILED');
          expect(await recorded()).toEqual(interrupted);

          expect(codeOf(await runFrom(0))).toBe('MIGRATION.CONCURRENT_CHANGE');
          expect(await recorded()).toEqual(interrupted);

          await driver.query('UPDATE a SET slug = 30 WHERE id = 3');
          expect(codeOf(await runFrom(2))).toBeUndefined();
          expect(await recorded()).toEqual({
            signatures: { app: end },
            ledger: ['drop_a', 'rename_b', 'unique_slug'],
            rows: 3,
          });
        }),
      SERVER,
    );
  });
});
