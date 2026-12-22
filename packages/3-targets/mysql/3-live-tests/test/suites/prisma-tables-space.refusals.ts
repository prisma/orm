import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import type { LiveServer } from '../live-server';
import {
  createReleaseCandidateTables,
  runFirstMigrationUntil,
  stopsChangingNothing,
  withDatabase,
} from './prisma-tables-space-helpers';

/**
 * The `_prisma` contract space's first migration refusing, before it changes anything, a database whose tables of Prisma's names are not Prisma's, or whose release candidates' tables something else depends on.
 */
export function describePrismaTablesRefusals(server: LiveServer): void {
  describe(`the _prisma contract space's first migration on ${server.displayName}`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    describe('stops, changing nothing,', () => {
      it.each([
        [
          "on a project's own table named prisma_config",
          ['CREATE TABLE prisma_config (owner text)'],
          'Table "prisma_config" has column `owner`, which Prisma did not create and does not keep.',
          [{ kind: 'table column', name: '`prisma_config`.`owner`' }],
        ],
        [
          'on a view named prisma_ledger',
          ['CREATE TABLE source (id int)', 'CREATE VIEW prisma_ledger AS SELECT id FROM source'],
          'Table "prisma_ledger" cannot be created while view `prisma_ledger` has its name.',
          [{ kind: 'view', name: '`prisma_ledger`' }],
        ],
      ] as const)('%s, naming it', async (_name, statements, message, blockingObjects) => {
        await withDatabase(server, async (driver) => {
          for (const statement of statements) await driver.query(statement);

          const { failure, unchanged } = await stopsChangingNothing(server, driver);

          expect({
            code: failure?.code,
            message: failure?.message,
            blockingObjects: failure?.meta['blockingObjects'],
            unchanged,
          }).toEqual({
            code: 'MIGRATION.PRECHECK_FAILED',
            message,
            blockingObjects,
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'foreign key',
          'CREATE TABLE parent (id int PRIMARY KEY)',
          'CREATE TABLE child (parent_id int, CONSTRAINT prisma_config_single_row FOREIGN KEY (parent_id) REFERENCES parent (id))',
        ],
        [
          'unique key',
          'CREATE TABLE parent (id int PRIMARY KEY)',
          'CREATE TABLE child (code int, CONSTRAINT prisma_config_single_row UNIQUE (code))',
        ],
      ])(
        "does not stop on another table's %s named prisma_config_single_row, whose name a check constraint may share",
        async (_kind, ...statements) => {
          await withDatabase(server, async (driver) => {
            for (const statement of statements) await driver.query(statement);

            const result = await server.applyPrismaContractSpace(driver);

            expect(result.ok && result.value.outcome).toBe('applied');
          });
        },
      );

      it("on another table's check constraint named prisma_config_single_row, naming the table, on MariaDB too, which keeps constraint names per table where MySQL keeps them for the whole database", async () => {
        await withDatabase(server, async (driver) => {
          await driver.query(
            'CREATE TABLE settings (id int, CONSTRAINT prisma_config_single_row CHECK (id = 1))',
          );

          const { failure, unchanged } = await stopsChangingNothing(server, driver);

          expect({
            code: failure?.code,
            message: failure?.message,
            blockingObjects: failure?.meta['blockingObjects'],
            unchanged,
          }).toEqual({
            code: 'MIGRATION.PRECHECK_FAILED',
            message:
              'Table "prisma_config" cannot be created while table `settings` has a check constraint named `prisma_config_single_row`.',
            blockingObjects: [{ kind: 'table', name: '`settings`' }],
            unchanged: true,
          });
        });
      });

      it("on a project's own prisma_config with another column after a first run that stopped once it created prisma_signatures, which vouches for no other table", async () => {
        await withDatabase(server, async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query(
            'CREATE TABLE prisma_config (id int NOT NULL PRIMARY KEY, policies text NOT NULL, note text)',
          );
          await runFirstMigrationUntil(server, driver, [
            ['_prisma.create-table.prisma_signatures', 1],
          ]);

          const { failure, unchanged } = await stopsChangingNothing(server, driver);

          expect({ code: failure?.code, message: failure?.message, unchanged }).toEqual({
            code: 'MIGRATION.PRECHECK_FAILED',
            message:
              'Table "prisma_config" has column `note`, which Prisma did not create and does not keep.',
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'without id as its primary key',
          'CREATE TABLE prisma_config (id int NOT NULL, policies text NOT NULL, CONSTRAINT prisma_config_single_row CHECK (id = 1))',
        ],
        [
          'without its check constraint',
          'CREATE TABLE prisma_config (id int NOT NULL PRIMARY KEY, policies text NOT NULL)',
        ],
      ])(
        "on a project's own prisma_config of Prisma's columns %s, which keep it to one row",
        async (_name, statement) => {
          await withDatabase(server, async (driver) => {
            await driver.query(statement);

            const { failure, unchanged } = await stopsChangingNothing(server, driver);

            expect({
              code: failure?.code,
              operationId: (failure?.meta['failedCheck'] as { operationId?: string } | undefined)
                ?.operationId,
              unchanged,
            }).toEqual({
              code: 'MIGRATION.PRECHECK_FAILED',
              operationId: '_prisma.check-tables-are-prisma-tables',
              unchanged: true,
            });
          });
        },
      );

      it("on a view in another database over a release candidate's table, naming it", async () => {
        await withMysqlDatabase(async ({ url, name }) => {
          const driver = await server.controlDriver.create(url);
          const other = `${name}_other`;
          try {
            await createReleaseCandidateTables(driver);
            await driver.query(`CREATE DATABASE \`${other}\``);
            await driver.query(
              `CREATE VIEW \`${other}\`.marker_view AS SELECT space FROM \`${name}\`._prisma_marker`,
            );

            const { failure, unchanged } = await stopsChangingNothing(server, driver);

            expect({ message: failure?.message, unchanged }).toEqual({
              message: `Table "_prisma_marker" cannot be dropped while view \`${other}.marker_view\` depends on it.`,
              unchanged: true,
            });
          } finally {
            try {
              await driver.query(`DROP DATABASE IF EXISTS \`${other}\``);
            } finally {
              await driver.close();
            }
          }
        }, server.urlVariable);
      });

      it('on a prisma_config a later release of Prisma 8 widened, while nothing records that the move finished', async () => {
        await withDatabase(server, async (driver) => {
          (await server.applyPrismaContractSpace(driver)).assertOk();
          await driver.query('ALTER TABLE prisma_config ADD COLUMN later text');
          await driver.query("DELETE FROM prisma_signatures WHERE space = '_prisma'");

          const { failure } = await stopsChangingNothing(server, driver);

          expect(failure?.message).toBe(
            'Table "prisma_config" has column `later`, which Prisma did not create and does not keep.',
          );
        });
      });

      it("on a project's own table named prisma_ledger whose columns have Prisma's names but other types", async () => {
        await withDatabase(server, async (driver) => {
          await driver.query(
            'CREATE TABLE prisma_ledger (id int PRIMARY KEY, created_at datetime(3) NOT NULL, space varchar(191) NOT NULL, migration_name text NOT NULL, migration_hash varchar(191) NOT NULL, origin_core_hash varchar(191), origin_profile_hash varchar(191), destination_core_hash varchar(191) NOT NULL, destination_profile_hash varchar(191), operations longtext NOT NULL)',
          );

          const { failure, unchanged } = await stopsChangingNothing(server, driver);

          expect({
            code: failure?.code,
            check: failure?.meta['failedCheck'],
            unchanged,
          }).toMatchObject({
            code: 'MIGRATION.PRECHECK_FAILED',
            check: {
              operationId: '_prisma.check-columns.prisma_ledger',
              description: expect.stringContaining(
                'must have column "id" of type bigint, NOT NULL',
              ),
            },
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'a column a project added',
          'ALTER TABLE _prisma_marker ADD COLUMN note text',
          'Table "_prisma_marker" has column `note`, which Prisma did not create and does not keep.',
        ],
        [
          'a generated column a project added',
          'ALTER TABLE _prisma_ledger ADD COLUMN size int AS (LENGTH(operations)) VIRTUAL',
          'Table "_prisma_ledger" has column `size`, which Prisma did not create and does not keep.',
        ],
        [
          'a view over it',
          'CREATE VIEW marker_view AS SELECT space FROM _prisma_marker',
          'Table "_prisma_marker" cannot be dropped while view `marker_view` depends on it.',
        ],
        [
          'a check constraint on it',
          "ALTER TABLE _prisma_marker ADD CONSTRAINT marker_space_check CHECK (space <> '')",
          'Table "_prisma_marker" cannot be dropped while it has check constraint `marker_space_check`, which would be lost with it.',
        ],
        [
          'a trigger on it',
          'CREATE TRIGGER ledger_audit BEFORE INSERT ON _prisma_ledger FOR EACH ROW SET NEW.space = NEW.space',
          'Table "_prisma_ledger" cannot be dropped while trigger `ledger_audit` depends on it.',
        ],
        [
          'a scheduled event that names it',
          'CREATE EVENT marker_touch ON SCHEDULE EVERY 1 DAY DO UPDATE _prisma_marker SET meta = meta',
          'Table "_prisma_marker" cannot be dropped while event `marker_touch` depends on it.',
        ],
        [
          "another table's foreign key to it",
          'CREATE TABLE ledger_note (ledger_id bigint, CONSTRAINT ledger_note_fk FOREIGN KEY (ledger_id) REFERENCES _prisma_ledger (id))',
          'Table "_prisma_ledger" cannot be dropped while table `ledger_note` depends on it.',
        ],
      ])("on a release candidate's table with %s, naming it", async (_name, statement, message) => {
        await withDatabase(server, async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query(statement);

          const { failure, unchanged } = await stopsChangingNothing(server, driver);

          expect({ code: failure?.code, message: failure?.message, unchanged }).toEqual({
            code: 'MIGRATION.PRECHECK_FAILED',
            message,
            unchanged: true,
          });
        });
      });

      it("names what depends on each of the release candidates' tables in one run", async () => {
        await withDatabase(server, async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query('CREATE VIEW marker_view AS SELECT space FROM _prisma_marker');
          await driver.query(
            'CREATE TRIGGER ledger_audit BEFORE INSERT ON _prisma_ledger FOR EACH ROW SET NEW.space = NEW.space',
          );

          const { failure, unchanged } = await stopsChangingNothing(server, driver);

          expect({
            message: failure?.message,
            blockingObjects: failure?.meta['blockingObjects'],
            unchanged,
          }).toEqual({
            message:
              'Table "_prisma_marker" cannot be dropped while view `marker_view` depends on it, and table "_prisma_ledger" cannot be dropped while trigger `ledger_audit` depends on it.',
            blockingObjects: [
              { kind: 'view', name: '`marker_view`' },
              { kind: 'trigger', name: '`ledger_audit`' },
            ],
            unchanged: true,
          });
        });
      });

      it.each([
        [
          'a _prisma_marker in another form',
          'ALTER TABLE _prisma_marker MODIFY COLUMN meta varchar(191) NOT NULL',
          '_prisma.check-release-candidate-columns._prisma_marker',
        ],
        [
          'a _prisma_ledger whose primary key is id with another column',
          'ALTER TABLE _prisma_ledger DROP PRIMARY KEY, ADD PRIMARY KEY (id, space)',
          '_prisma.check-release-candidate-tables',
        ],
      ])('on %s', async (_name, statement, operationId) => {
        await withDatabase(server, async (driver) => {
          await createReleaseCandidateTables(driver);
          await driver.query(statement);

          const { failure, unchanged } = await stopsChangingNothing(server, driver);

          expect({
            code: failure?.code,
            operationId: (failure?.meta['failedCheck'] as { operationId?: string } | undefined)
              ?.operationId,
            unchanged,
          }).toEqual({ code: 'MIGRATION.PRECHECK_FAILED', operationId, unchanged: true });
        });
      });
    });
  });
}
