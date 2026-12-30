import mariadbAdapter from '@internal/adapter-mariadb/control';
import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import mariadbDriver from '@internal/driver-mariadb/control';
import sql, { type SqlControlFamilyInstance } from '@internal/family-sql/control';
import {
  createControlStack,
  type MigrationOperationPolicy,
  type MigrationPlan,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import mariadb from '@internal/target-mariadb/control';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import { emitContractFile, emitFixture as emitContractFixture } from './emit';

type MariadbControlDriver = SqlControlDriverInstance<'mariadb'>;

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

function createAdapter() {
  return mariadbAdapter.create(controlStack);
}

async function emitFixture(name: string): Promise<Contract<SqlStorage>> {
  return (await emitContractFixture(name)).contract;
}

async function withDriver<T>(
  fn: (driver: MariadbControlDriver, family: SqlControlFamilyInstance) => Promise<T>,
): Promise<T> {
  return withMysqlDatabase(async ({ url }) => {
    const driver = await mariadbDriver.create(url, {
      sessionSettings: mariadb.sessionSettings ?? {},
    });
    try {
      const family = sql.create(controlStack);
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
      return await fn(driver, family);
    } finally {
      await driver.close();
    }
  }, SERVER);
}

async function plan(
  driver: MariadbControlDriver,
  family: SqlControlFamilyInstance,
  contract: Contract<SqlStorage>,
): Promise<MigrationPlan> {
  const result = mariadb.migrations.createPlanner(createAdapter()).plan({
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

async function planAndApply(
  driver: MariadbControlDriver,
  family: SqlControlFamilyInstance,
  contract: Contract<SqlStorage>,
): Promise<void> {
  const migration = await plan(driver, family, contract);
  const applied = await mariadb.migrations.createRunner(family).execute({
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
  if (!applied.ok) throw applied.failure;
}

async function verify(
  driver: MariadbControlDriver,
  family: SqlControlFamilyInstance,
  contract: Contract<SqlStorage>,
): Promise<true | readonly string[]> {
  const verified = family.verifySchema({
    contract,
    schema: await family.introspect({ driver, contract }),
    strict: true,
    frameworkComponents,
  });
  if (verified.ok) return true;
  return [...JSON.stringify(verified).matchAll(/index:[A-Za-z_]+/g)]
    .map(([path]) => path)
    .filter((path, at, paths) => paths.indexOf(path) === at)
    .sort();
}

async function introspect(driver: MariadbControlDriver, contract?: unknown): Promise<SqlSchemaIR> {
  return (await createAdapter().introspect(driver, contract)) as SqlSchemaIR;
}

async function collations(driver: MariadbControlDriver, table: string): Promise<readonly string[]> {
  const { rows } = await driver.query<{
    INDEX_NAME: string;
    COLUMN_NAME: string;
    COLLATION: string | null;
  }>(
    'SELECT INDEX_NAME, COLUMN_NAME, COLLATION FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX',
    [table],
  );
  return rows.map((row) => `${row.INDEX_NAME} ${row.COLUMN_NAME} ${row.COLLATION}`);
}

describe('ordered index columns on MariaDB', { timeout: timeouts.databaseOperation }, () => {
  it('creates ASC, DESC and mixed indexes as the contract orders them, which verify, plan nothing more, and differ from a contract without the order', async () => {
    const ordered = await emitFixture('ordered-indexes');
    const unordered = await emitFixture('unordered-indexes');
    await withDriver(async (driver, family) => {
      await planAndApply(driver, family, ordered);
      expect({
        stored: await collations(driver, 'Post'),
        verified: await verify(driver, family, ordered),
        planAgain: (await plan(driver, family, ordered)).operations.length,
        withoutOrder: await verify(driver, family, unordered),
      }).toEqual({
        stored: [
          'Post_asc_idx score A',
          'Post_desc_idx createdAt D',
          'Post_mixed_idx userId A',
          'Post_mixed_idx createdAt D',
          'Post_mixed_idx score A',
          'PRIMARY id A',
        ],
        verified: true,
        planAgain: 0,
        withoutOrder: ['index:Post_desc_idx', 'index:Post_mixed_idx'],
      });
    });
  });

  it('reports a DESC index created by hand as different from the ascending index of that name in the contract', async () => {
    const unordered = await emitFixture('unordered-indexes');
    await withDriver(async (driver, family) => {
      await planAndApply(driver, family, unordered);
      await driver.query('DROP INDEX `Post_desc_idx` ON `Post`');
      await driver.query('CREATE INDEX `Post_desc_idx` ON `Post` (`createdAt` DESC)');
      expect({
        stored: (await collations(driver, 'Post')).filter((row) => row.startsWith('Post_desc')),
        verified: await verify(driver, family, unordered),
      }).toEqual({
        stored: ['Post_desc_idx createdAt D'],
        verified: ['index:Post_desc_idx'],
      });
    });
  });

  it('introspects a unique index with a DESC column created by hand as a unique index, not a unique constraint', async () => {
    await withDriver(async (driver) => {
      await driver.query(
        'CREATE TABLE `Tag` (`id` int NOT NULL, `label` varchar(191) NOT NULL, PRIMARY KEY (`id`), UNIQUE INDEX `Tag_label_key` (`label` DESC))',
      );
      const { rows } = await driver.query<{ CONSTRAINT_TYPE: string }>(
        "SELECT CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Tag' AND CONSTRAINT_NAME = 'Tag_label_key'",
      );
      const tag = (await introspect(driver)).tables['Tag'];
      expect({
        reportedAs: rows.map((row) => row.CONSTRAINT_TYPE),
        stored: (await collations(driver, 'Tag')).filter((row) => row.startsWith('Tag_label')),
        uniques: tag?.uniques.map((unique) => unique.name),
        indexes: tag?.indexes.map(({ name, columns, unique }) => ({ name, columns, unique })),
      }).toEqual({
        reportedAs: ['UNIQUE'],
        stored: ['Tag_label_key label D'],
        uniques: [],
        indexes: [
          {
            name: 'Tag_label_key',
            columns: [{ name: 'label', direction: 'desc' }],
            unique: true,
          },
        ],
      });
    });
  });

  it('applies a foreign key whose only index is DESC, which InnoDB uses for the key without adding an index of its own', async () => {
    const contract = await emitFixture('descending-foreign-key-index');
    await withDriver(async (driver, family) => {
      await planAndApply(driver, family, contract);
      expect({
        stored: await collations(driver, 'Comment'),
        introspected: (await introspect(driver, contract)).tables['Comment']?.indexes.map(
          ({ name, columns }) => ({ name, columns }),
        ),
        verified: await verify(driver, family, contract),
        planAgain: (await plan(driver, family, contract)).operations.length,
      }).toEqual({
        stored: ['Comment_postId_desc_idx postId D', 'PRIMARY id A'],
        introspected: [
          { name: 'Comment_postId_desc_idx', columns: [{ name: 'postId', direction: 'desc' }] },
        ],
        verified: true,
        planAgain: 0,
      });
    });
  });

  it('round-trips the example emitted from the Prisma schema and from TypeScript, and reports its DESC column made ASC by hand', async () => {
    const [fromPsl, fromTypeScript] = await Promise.all([
      emitContractFile('sorted-example.prisma'),
      emitContractFile('sorted-example-contract.ts'),
    ]);
    const contract = fromPsl.contract;
    const ordered = contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.table?.[
      'Post'
    ]?.indexes.find((index) => index.prefix === 'Post_userId_createdAt_idx');
    if (ordered === undefined) throw new Error('the example has no index on userId, createdAt');
    await withDriver(async (driver, family) => {
      await planAndApply(driver, family, contract);
      const applied = {
        stored: await collations(driver, 'Post'),
        verified: await verify(driver, family, contract),
        planAgain: (await plan(driver, family, contract)).operations.length,
      };
      await driver.query(`DROP INDEX \`${ordered.name}\` ON \`Post\``);
      await driver.query(
        `CREATE INDEX \`${ordered.name}\` ON \`Post\` (\`userId\`, \`createdAt\`)`,
      );
      expect({
        sameContract: fromTypeScript.contractJson,
        ...applied,
        madeAscending: await verify(driver, family, contract),
      }).toEqual({
        sameContract: fromPsl.contractJson,
        stored: [
          'Post_title_idx_c6c13b9e title A',
          'Post_userId_createdAt_idx_36535c62 userId A',
          'Post_userId_createdAt_idx_36535c62 createdAt D',
          'PRIMARY id A',
        ],
        verified: true,
        planAgain: 0,
        madeAscending: ['index:Post_userId_createdAt_idx_'],
      });
    });
  });
});
