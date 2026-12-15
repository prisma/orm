import { randomUUID } from 'node:crypto';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import type { PostgresPlanTargetDetails } from '@internal/target-postgres/planner-target-details';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  contract,
  createDriver,
  createMigrationPlan,
  createPrismaTables,
  familyInstance,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  synthEdges,
  testTimeout,
  toPlanContractInfo,
} from './fixtures/runner-fixtures';

const connectionString = process.env['PRISMA_REAL_POSTGRES_LOCK_TEST_URL'];
const tableName = `prisma_31182_lock_timeout_${randomUUID().replaceAll('-', '')}`;

describe.runIf(connectionString !== undefined)(
  'PostgresMigrationRunner lock timeout — real Postgres',
  () => {
    let runnerDriver: PostgresControlDriver;
    let blockerDriver: PostgresControlDriver;

    beforeAll(async () => {
      runnerDriver = await createDriver(connectionString!);
      blockerDriver = await createDriver(connectionString!);
      await createPrismaTables(runnerDriver);
      await runnerDriver.query(`CREATE TABLE public."${tableName}" (id integer)`);
    }, testTimeout);

    afterAll(async () => {
      await blockerDriver?.query('ROLLBACK').catch(() => undefined);
      await blockerDriver?.close();
      if (runnerDriver) {
        await runnerDriver
          .query(`DROP TABLE IF EXISTS public."${tableName}"`)
          .catch(() => undefined);
        await runnerDriver.close();
      }
    }, testTimeout);

    it('aborts ALTER TABLE after the default lock timeout when another transaction holds a read lock', {
      timeout: testTimeout,
    }, async () => {
      const lockSetting = await runnerDriver.query<{ setting: string; source: string }>(
        `SELECT current_setting('lock_timeout') AS setting, source
           FROM pg_settings WHERE name = 'lock_timeout'`,
      );
      expect(lockSetting.rows[0]).toMatchObject({ setting: '0', source: 'default' });

      await blockerDriver.query('BEGIN');
      await blockerDriver.query(`SELECT * FROM public."${tableName}"`);

      const plan = createMigrationPlan<PostgresPlanTargetDetails>({
        targetId: 'postgres',
        spaceId: APP_SPACE_ID,
        origin: null,
        destination: toPlanContractInfo(contract),
        operations: [
          {
            id: `table.${tableName}`,
            label: 'Add a column while the table is locked',
            summary: 'Test real PostgreSQL lock timeout behavior',
            operationClass: 'additive',
            target: {
              id: 'postgres',
              details: {
                schema: 'public',
                objectType: 'table',
                name: tableName,
              },
            },
            precheck: [],
            execute: [
              {
                description: 'add column while another transaction holds a read lock',
                sql: `ALTER TABLE public."${tableName}" ADD COLUMN added text`,
              },
            ],
            postcheck: [],
          },
        ],
        providedInvariants: [],
      });

      try {
        const result = await postgresTargetDescriptor.createRunner(familyInstance).execute({
          driver: runnerDriver,
          perSpaceOptions: [
            {
              space: APP_SPACE_ID,
              plan,
              migrationEdges: synthEdges(plan),
              driver: runnerDriver,
              destinationContract: contract,
              policy: INIT_ADDITIVE_POLICY,
              frameworkComponents,
            },
          ],
        });

        expect(result.ok).toBe(false);
        const failure = result.assertNotOk();
        expect(failure.code).toBe('MIGRATION.LOCK_TIMEOUT');
        expect(failure.message).toMatch(/could not acquire a PostgreSQL lock/i);
        expect(failure.meta).toMatchObject({
          operationId: `table.${tableName}`,
          sqlState: '55P03',
          table: tableName,
        });

        const column = await runnerDriver.query<{ exists: boolean }>(
          `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'added'
             ) AS exists`,
          [tableName],
        );
        expect(column.rows[0]?.exists).toBe(false);
      } finally {
        await blockerDriver.query('ROLLBACK').catch(() => undefined);
      }
    });
  },
);
