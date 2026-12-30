import type { Contract } from '@internal/contract/types';
import type { MysqlControlDriver } from '@internal/driver-mysql/control';
import mysqlDriver from '@internal/driver-mysql/control';
import sql, { type SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import {
  isPrismaContractSpace,
  type MigrationPlan,
  type MigrationRunnerResult,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { SqlStorage } from '@internal/sql-contract/types';
import mysql, { type MysqlPlanTargetDetails } from '@internal/target-mysql/control';
import { acquireSignatureLock, releaseSignatureLock } from '@internal/target-mysql/signature-lock';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import {
  defineContract,
  mysql8_4,
  mysqlDriver as mysqlDriverCapabilities,
} from '../../src/exports/contract-builder';
import { emitFixture } from '../emit';
import { exampleTablesDdl, frameworkComponents, loadExampleContract } from '../example-contract';
import {
  contractRepointedToAdmin,
  contractWithEdgeDefaults,
  contractWithKeyOn,
  contractWithNickname,
  contractWithoutForeignKey,
  contractWithScalarTypes,
  contractWithUnindexedForeignKey,
} from './contracts';
import {
  applyPrismaContractSpace,
  controlStack,
  createAdapter,
  EVERY_CLASS,
  operationSql,
} from './planner-harness';

/** A plan for `contract` whose one operation fails when it runs, before it changes anything. */
function failingPlan(contract: Contract<SqlStorage>): MigrationPlan {
  return createMigrationPlan<MysqlPlanTargetDetails>({
    targetId: 'mysql',
    spaceId: 'app',
    origin: null,
    destination: { storageHash: contract.storage.storageHash },
    operations: [
      {
        id: 'table.Post',
        label: 'Create table Post',
        operationClass: 'additive',
        target: { id: 'mysql', details: { objectType: 'table', name: 'Post' } },
        precheck: [],
        execute: [
          { description: 'read a table that does not exist', sql: 'SELECT * FROM `missing`' },
        ],
        postcheck: [{ description: 'never holds', sql: 'SELECT 0' }],
      },
    ],
    providedInvariants: [],
  });
}

function auditContract() {
  return defineContract(
    { requiredCapabilities: [...mysql8_4, ...mysqlDriverCapabilities] },
    ({ field, model, type }) => ({
      models: {
        AuditLog: model('AuditLog', {
          fields: { id: field.column(type.Int()).id(), action: field.column(type.String()) },
        }),
      },
    }),
  );
}

async function withDriver<T>(
  url: string,
  fn: (driver: MysqlControlDriver, family: SqlControlFamilyInstance) => Promise<T>,
): Promise<T> {
  const driver = await mysqlDriver.create(url);
  try {
    const family = sql.create(controlStack);
    await applyPrismaContractSpace(driver, family);
    return await fn(driver, family);
  } finally {
    await driver.close();
  }
}

async function planResult(
  driver: MysqlControlDriver,
  family: SqlControlFamilyInstance,
  space: string,
  contract: Contract<SqlStorage>,
) {
  return mysql.migrations.createPlanner(createAdapter()).plan({
    contract,
    schema: await family.introspect({ driver, contract }),
    policy: EVERY_CLASS,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents,
    spaceId: space,
    snapshotsImportPath: '../../snapshots',
  });
}

async function planAgainst(
  driver: MysqlControlDriver,
  family: SqlControlFamilyInstance,
  space: string,
  contract: Contract<SqlStorage>,
) {
  const result = await planResult(driver, family, space, contract);
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result.plan;
}

async function indexNames(driver: MysqlControlDriver, table: string): Promise<readonly string[]> {
  const { rows } = await driver.query<{ INDEX_NAME: string }>(
    'SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY INDEX_NAME',
    [table],
  );
  return rows.map((row) => row.INDEX_NAME);
}

function spaceOptions(
  driver: MysqlControlDriver,
  space: string,
  plan: MigrationPlan,
  contract: Contract<SqlStorage>,
  signedAt: string | undefined,
) {
  return {
    space,
    plan,
    driver,
    destinationContract: contract,
    policy: EVERY_CLASS,
    frameworkComponents,
    strictVerification: false,
    migrationEdges: [
      buildFabricatedMigrationEdge({
        currentSignatureStorageHash: signedAt,
        destinationStorageHash: plan.destination.storageHash,
        operationCount: plan.operations.length,
      }),
    ],
  };
}

/** Applies the plans of `spaces`, each planned from the signature its space has now, as every command plans. */
async function apply(
  family: SqlControlFamilyInstance,
  driver: MysqlControlDriver,
  spaces: readonly (readonly [string, MigrationPlan, Contract<SqlStorage>])[],
): Promise<MigrationRunnerResult> {
  const signedAt = await signatureHashes(family, driver);
  return mysql.migrations.createRunner(family).execute({
    driver,
    perSpaceOptions: spaces.map(([space, plan, contract]) =>
      spaceOptions(driver, space, plan, contract, signedAt[space]),
    ),
  });
}

/** The signature of each space but the `_prisma` space, which every test brings up to date first. */
async function signatureHashes(family: SqlControlFamilyInstance, driver: MysqlControlDriver) {
  const signatures = await family.readAllSignatures({ driver });
  return Object.fromEntries(
    [...signatures]
      .filter(([space]) => !isPrismaContractSpace(space))
      .map(([space, signature]) => [space, signature.storageHash]),
  );
}

async function lockIsFree(url: string): Promise<boolean> {
  const other = await mysqlDriver.create(url);
  try {
    await acquireSignatureLock(other, 0);
    await releaseSignatureLock(other);
    return true;
  } catch {
    return false;
  } finally {
    await other.close();
  }
}

describe('migrating a MySQL database', { timeout: timeouts.databaseOperation }, () => {
  it('applies the example contract, which then verifies and signs', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const contract = loadExampleContract();
        const plan = await planAgainst(driver, family, 'app', contract);
        const applied = await apply(family, driver, [['app', plan, contract]]);

        const verified = family.verifySchema({
          contract,
          schema: await family.introspect({ driver, contract }),
          strict: true,
          frameworkComponents,
        });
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
          applied: applied.ok,
          verified: verified.ok,
          signatures: await signatureHashes(family, driver),
          signed: signed.map(({ status }) => status),
          lockFree: await lockIsFree(url),
        }).toEqual({
          applied: true,
          verified: true,
          signatures: { app: contract.storage.storageHash },
          signed: ['unchanged'],
          lockFree: true,
        });
      }),
    );
  });

  it('applies a column of each scalar convenience type with its default, which then verifies strictly and plans nothing more', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const contract = contractWithScalarTypes();
        const plan = await planAgainst(driver, family, 'app', contract);
        const applied = await apply(family, driver, [['app', plan, contract]]);
        const { rows } = await driver.query<{ COLUMN_NAME: string; COLUMN_TYPE: string }>(
          "SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Measure' ORDER BY ORDINAL_POSITION",
        );
        const verified = family.verifySchema({
          contract,
          schema: await family.introspect({ driver, contract }),
          strict: true,
          frameworkComponents,
        });
        const again = await planAgainst(driver, family, 'app', contract);
        expect({
          applied: applied.ok,
          columns: rows.map((row) => `${row.COLUMN_NAME} ${row.COLUMN_TYPE}`),
          verified: verified.ok ? true : verified,
          planAgain: again.operations.length,
        }).toEqual({
          applied: true,
          columns: [
            'id int',
            'count bigint',
            'ratio double',
            'amount decimal(65,30)',
            'price decimal(10,2)',
            'label text',
            'name varchar(40)',
            'on tinyint(1)',
            'data longblob',
            'doc json',
            'extra json',
          ],
          verified: true,
          planAgain: 0,
        });
      }),
    );
  });

  it('applies the empty and edge defaults of bytes, text and JSON and a whole number on a decimal without a precision, which then verify strictly, plan nothing more and fill a row', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const contract = contractWithEdgeDefaults();
        const applied = await apply(family, driver, [
          ['app', await planAgainst(driver, family, 'app', contract), contract],
        ]);
        const verified = family.verifySchema({
          contract,
          schema: await family.introspect({ driver, contract }),
          strict: true,
          frameworkComponents,
        });
        const again = await planAgainst(driver, family, 'app', contract);
        await driver.query('INSERT INTO `Edge` (`id`) VALUES (1)');
        const { rows } = await driver.query<Record<string, unknown>>(
          'SELECT HEX(`noBytes`) AS noBytes, HEX(`bytes`) AS bytes, `blank`, `accented`, CAST(`jsonNull` AS CHAR) AS jsonNull, CAST(`jsonString` AS CHAR) AS jsonString, CAST(`jsonArray` AS CHAR) AS jsonArray, CAST(`jsonObject` AS CHAR) AS jsonObject, CAST(`jsonAccented` AS CHAR) AS jsonAccented, CAST(`whole` AS CHAR) AS whole, CAST(`wholeText` AS CHAR) AS wholeText, CAST(`zeroText` AS CHAR) AS zeroText FROM `Edge`',
        );
        expect({
          applied: applied.ok ? true : applied.failure,
          verified: verified.ok ? true : verified,
          planAgain: again.operations.length,
          row: rows[0],
        }).toEqual({
          applied: true,
          verified: true,
          planAgain: 0,
          row: {
            noBytes: '',
            bytes: 'C3A900FF',
            blank: '',
            accented: 'é€😀',
            jsonNull: 'null',
            jsonString: '""',
            jsonArray: '[]',
            jsonObject: '{}',
            jsonAccented: '{"k": "é€😀"}',
            whole: '-12',
            wholeText: '12',
            zeroText: '0',
          },
        });
      }),
    );
  });

  it('applies whole-number defaults written with a zero fraction on a decimal without a precision, which then verify strictly, plan nothing more and fill a row', async () => {
    const contract = await emitFixture('decimal-defaults');
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const applied = await apply(family, driver, [
          ['app', await planAgainst(driver, family, 'app', contract), contract],
        ]);
        const verified = family.verifySchema({
          contract,
          schema: await family.introspect({ driver, contract }),
          strict: true,
          frameworkComponents,
        });
        const again = await planAgainst(driver, family, 'app', contract);
        await driver.query('INSERT INTO `Price` (`id`) VALUES (1)');
        const { rows } = await driver.query<Record<string, unknown>>(
          'SELECT CAST(`text` AS CHAR) AS text, CAST(`number` AS CHAR) AS number, CAST(`zero` AS CHAR) AS zero, CAST(`ten` AS CHAR) AS ten, CAST(`cents` AS CHAR) AS cents FROM `Price`',
        );
        expect({
          applied: applied.ok ? true : applied.failure,
          verified: verified.ok ? true : verified,
          planAgain: again.operations.length,
          row: rows[0],
        }).toEqual({
          applied: true,
          verified: true,
          planAgain: 0,
          row: { text: '12', number: '12', zero: '0', ten: '-12', cents: '1.50' },
        });
      }),
    );
  });

  it.for([
    ['bytes', 'id', "BLOB/TEXT column 'key' used in key specification without a key length"],
    ['bytes', 'unique', "BLOB/TEXT column 'key' used in key specification without a key length"],
    ['text', 'id', "BLOB/TEXT column 'key' used in key specification without a key length"],
    ['text', 'unique', "BLOB/TEXT column 'key' used in key specification without a key length"],
    [
      'json',
      'id',
      "JSON column 'key' supports indexing only via generated columns on a specified JSON path",
    ],
    [
      'json',
      'unique',
      "JSON column 'key' supports indexing only via generated columns on a specified JSON path",
    ],
  ] as const)(
    'fails to apply a key on a %s field, @%s, when the migration runs, as the scalar type reference says',
    async ([key, kind, message]) => {
      await withMysqlDatabase(({ url }) =>
        withDriver(url, async (driver, family) => {
          const contract = contractWithKeyOn(key, kind);
          const applied = await apply(family, driver, [
            ['app', await planAgainst(driver, family, 'app', contract), contract],
          ]);
          expect(applied.ok ? undefined : applied.failure).toMatchObject({
            code: 'MIGRATION.EXECUTION_FAILED',
            why: expect.stringContaining(message),
          });
        }),
      );
    },
  );

  it("signs a database made by hand, once the _prisma space has created Prisma's own tables", async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        for (const statement of exampleTablesDdl) await driver.query(statement);
        const contract = loadExampleContract();
        const { outcomes: signed } = await family.signSpaces({
          driver,
          spaces: [{ space: 'app', contract, expected: null }],
        });
        expect({
          signed: signed.map(({ status }) => status),
          signatures: await signatureHashes(family, driver),
          lockFree: await lockIsFree(url),
        }).toEqual({
          signed: ['created'],
          signatures: { app: contract.storage.storageHash },
          lockFree: true,
        });
      }),
    );
  });

  it('adds a nullable column and drops it again', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const base = loadExampleContract();
        const withNickname = contractWithNickname();
        const steps = [base, withNickname, base];
        const planned: { id: string; sql: string[] }[][] = [];
        for (const contract of steps) {
          const plan = await planAgainst(driver, family, 'app', contract);
          planned.push(await operationSql(plan));
          const applied = await apply(family, driver, [['app', plan, contract]]);
          if (!applied.ok) throw applied.failure;
        }
        const columns = await driver.query<{ COLUMN_NAME: string }>(
          "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'User' ORDER BY COLUMN_NAME",
        );
        expect({
          added: planned[1],
          dropped: planned[2],
          columns: columns.rows.map((row) => row.COLUMN_NAME),
        }).toEqual({
          added: [
            {
              id: 'column.User.nickname',
              sql: ['ALTER TABLE `User` ADD COLUMN `nickname` varchar(191)'],
            },
          ],
          dropped: [
            {
              id: 'dropColumn.User.nickname',
              sql: ['ALTER TABLE `User` DROP COLUMN `nickname`'],
            },
          ],
          columns: ['email', 'id', 'role'],
        });
      }),
    );
  });

  it('drops the index InnoDB made for a foreign key when the key goes and its column stays', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const planned: { id: string; sql: string[] }[][] = [];
        for (const contract of [contractWithUnindexedForeignKey(), contractWithoutForeignKey()]) {
          const plan = await planAgainst(driver, family, 'app', contract);
          planned.push(await operationSql(plan));
          const applied = await apply(family, driver, [['app', plan, contract]]);
          if (!applied.ok) throw applied.failure;
        }
        const withoutForeignKey = contractWithoutForeignKey();
        const verified = family.verifySchema({
          contract: withoutForeignKey,
          schema: await family.introspect({ driver, contract: withoutForeignKey }),
          strict: true,
          frameworkComponents,
        });
        expect({
          dropped: planned[1],
          verified: verified.ok,
          postIndexes: await indexNames(driver, 'Post'),
        }).toEqual({
          dropped: [
            {
              id: 'dropForeignKey.Post.Post_authorId_fkey',
              sql: ['ALTER TABLE `Post` DROP FOREIGN KEY `Post_authorId_fkey`'],
            },
            {
              id: 'dropIndex.Post.Post_authorId_fkey',
              sql: ['DROP INDEX `Post_authorId_fkey` ON `Post`'],
            },
          ],
          verified: true,
          postIndexes: ['PRIMARY'],
        });
      }),
    );
  });

  it('re-points a relation on a column with no index, and the database then verifies strictly', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const planned: { id: string; sql: string[] }[][] = [];
        for (const contract of [contractWithUnindexedForeignKey(), contractRepointedToAdmin()]) {
          const plan = await planAgainst(driver, family, 'app', contract);
          planned.push(await operationSql(plan));
          const applied = await apply(family, driver, [['app', plan, contract]]);
          if (!applied.ok) throw applied.failure;
        }
        const repointed = contractRepointedToAdmin();
        const verified = family.verifySchema({
          contract: repointed,
          schema: await family.introspect({ driver, contract: repointed }),
          strict: true,
          frameworkComponents,
        });
        expect({
          order: planned[1]?.map(({ id }) => id),
          verified: verified.ok,
        }).toEqual({
          order: [
            'dropForeignKey.Post.Post_authorId_fkey',
            'dropIndex.Post.Post_authorId_fkey',
            'table.Admin',
            'foreignKey.Post.Post_authorId_fkey',
          ],
          verified: true,
        });
      }),
    );
  });

  it('refuses to drop the index a kept foreign key uses, before it changes anything', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const contract = loadExampleContract();
        const applied = await apply(family, driver, [
          ['app', await planAgainst(driver, family, 'app', contract), contract],
        ]);
        if (!applied.ok) throw applied.failure;
        const before = await indexNames(driver, 'Post');
        const refused = await planResult(driver, family, 'app', contractWithUnindexedForeignKey());
        expect({
          conflicts:
            refused.kind === 'failure' ? refused.conflicts.map(({ summary }) => summary) : [],
          unchanged: (await indexNames(driver, 'Post')).join() === before.join(),
        }).toEqual({
          conflicts: [
            `Dropping index ${before.find((name) => name.startsWith('Post_authorId_idx'))}, which foreign key Post_authorId_fkey uses, is not yet supported by the migration planner (Post)`,
          ],
          unchanged: true,
        });
      }),
    );
  });

  it('leaves the spaces before a failed one applied, and finishes on a second run', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const audit = auditContract();
        const app = loadExampleContract();
        const auditPlan = await planAgainst(driver, family, 'audit', audit);
        const appPlan = await planAgainst(driver, family, 'app', app);

        const failed = await apply(family, driver, [
          ['audit', auditPlan, audit],
          ['app', failingPlan(app), app],
        ]);
        const afterFailure = await signatureHashes(family, driver);
        const lockFreeAfterFailure = await lockIsFree(url);

        const rerun = await apply(family, driver, [
          ['audit', auditPlan, audit],
          ['app', appPlan, app],
        ]);

        expect({
          failure: failed.ok
            ? undefined
            : {
                code: failed.failure.code,
                failingSpace: failed.failure.meta.failingSpace,
                databaseUnchanged: failed.failure.meta.databaseUnchanged,
              },
          afterFailure,
          lockFreeAfterFailure,
          rerun: rerun.ok
            ? rerun.value.perSpaceResults.map(({ space, value }) => [
                space,
                value.operationsExecuted,
              ])
            : rerun.failure,
          afterRerun: await signatureHashes(family, driver),
        }).toEqual({
          failure: {
            code: 'MIGRATION.EXECUTION_FAILED',
            failingSpace: 'app',
            databaseUnchanged: false,
          },
          afterFailure: { audit: audit.storage.storageHash },
          lockFreeAfterFailure: true,
          rerun: [
            ['audit', 0],
            ['app', 4],
          ],
          afterRerun: { audit: audit.storage.storageHash, app: app.storage.storageHash },
        });
      }),
    );
  });

  it('refuses the second of two runners started at once with a signature origin mismatch, changing nothing', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const base = loadExampleContract();
        const applied = await apply(family, driver, [
          ['app', await planAgainst(driver, family, 'app', base), base],
        ]);
        if (!applied.ok) throw applied.failure;
        const withNickname = contractWithNickname();
        const planned = mysql.migrations.createPlanner(createAdapter()).plan({
          contract: withNickname,
          schema: await family.introspect({ driver }),
          policy: EVERY_CLASS,
          fromContract: base,
          origin: { storageHash: base.storage.storageHash },
          statements: [],
          frameworkComponents,
          spaceId: 'app',
          snapshotsImportPath: '../../snapshots',
        });
        if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
        const runOnItsOwnConnection = () =>
          withDriver(url, (own, ownFamily) =>
            apply(ownFamily, own, [['app', planned.plan, withNickname]]),
          );

        const outcomes = await Promise.all([runOnItsOwnConnection(), runOnItsOwnConnection()]);

        expect({
          outcomes: outcomes
            .map((outcome) =>
              outcome.ok
                ? 'applied'
                : `${outcome.failure.code} databaseUnchanged=${outcome.failure.meta.databaseUnchanged}`,
            )
            .sort(),
          signatures: await signatureHashes(family, driver),
          lockFree: await lockIsFree(url),
        }).toEqual({
          outcomes: ['MIGRATION.SIGNATURE_ORIGIN_MISMATCH databaseUnchanged=true', 'applied'],
          signatures: { app: withNickname.storage.storageHash },
          lockFree: true,
        });
      }),
    );
  });

  it('says the apply changed nothing when the first space fails before it runs anything', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const app = loadExampleContract();
        const failed = await apply(family, driver, [['app', failingPlan(app), app]]);
        expect(failed.ok ? undefined : failed.failure.meta).toMatchObject({
          failingSpace: 'app',
          databaseUnchanged: true,
        });
      }),
    );
  });
});
