import { asNamespaceId } from '@internal/contract/types';
/**
 * `replaceStoredValue` and `removeStoredValue` against a real database: each rewrites the rows that hold the
 * value and leaves the others, its postcheck holds afterwards, and the runner skips it on a
 * second run.
 */
import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import {
  DeleteEveryRowCall,
  DeleteRowsCall,
  RemoveStoredValueCall,
  ReplaceStoredValueCall,
} from '@internal/target-postgres/op-factory-call';
import type { PostgresPlanTargetDetails } from '@internal/target-postgres/planner-target-details';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  contract,
  createDriver,
  createMigrationPlan,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  LEDGER_TEST_SPACE_ID,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  synthEdges,
  testTimeout,
  toPlanContractInfo,
} from './fixtures/runner-fixtures';

type Op = SqlMigrationPlanOperation<PostgresPlanTargetDetails>;

describe('Postgres stored value operations', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    await database?.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
    await driver.query('drop schema if exists app cascade');
    await driver.query('create schema app');
    await driver.query(
      'create table app.task (id int primary key, state text, rank int4, labels text[], ranks int4[])',
    );
  }, testTimeout);

  afterEach(async () => {
    await driver?.close();
  }, testTimeout);

  async function postchecksHold(op: Op): Promise<boolean> {
    for (const step of op.postcheck) {
      const result = await driver.query<{ result: boolean }>(step.sql, step.params ?? []);
      if (result.rows[0]?.result !== true) return false;
    }
    return true;
  }

  async function runnerResult(op: Op, runWith: PostgresControlDriver = driver) {
    const plan = createMigrationPlan<PostgresPlanTargetDetails>({
      targetId: 'postgres',
      spaceId: LEDGER_TEST_SPACE_ID,
      origin: null,
      destination: toPlanContractInfo(contract),
      operations: [op],
      providedInvariants: [],
    });
    return postgresTargetDescriptor.createRunner(familyInstance).execute({
      driver: runWith,
      perSpaceOptions: [
        {
          space: LEDGER_TEST_SPACE_ID,
          plan,
          migrationEdges: synthEdges(plan),
          driver: runWith,
          destinationContract: contract,
          policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
          frameworkComponents,
        },
      ],
    });
  }

  async function operationsExecuted(op: Op): Promise<number> {
    const result = await runnerResult(op);
    if (!result.ok) throw new Error(`${result.failure.code}: ${result.failure.message}`);
    return result.value.perSpaceResults.reduce(
      (sum, { value }) => sum + value.operationsExecuted,
      0,
    );
  }

  async function runTwice(op: Op): Promise<void> {
    expect(await postchecksHold(op), 'postcheck before').toBe(false);
    expect(await operationsExecuted(op), 'first run').toBe(1);
    expect(await postchecksHold(op), 'postcheck after').toBe(true);
    expect(await operationsExecuted(op), 'second run').toBe(0);
  }

  async function rows(columns: string): Promise<unknown[]> {
    return (await driver.query(`select id, ${columns} from app.task order by id`)).rows;
  }

  it('replaces a text value in the rows that hold it, and leaves the others', {
    timeout: testTimeout,
  }, async () => {
    await driver.query(
      `insert into app.task (id, state) values (1, 'ARCHIVED'), (2, 'ACTIVE'), (3, null), (4, 'ARCHIVED')`,
    );

    await runTwice(
      await new ReplaceStoredValueCall('app', 'task', 'state', 'ARCHIVED', 'RETIRED', false).toOp(),
    );

    expect(await rows('state')).toEqual([
      { id: 1, state: 'RETIRED' },
      { id: 2, state: 'ACTIVE' },
      { id: 3, state: null },
      { id: 4, state: 'RETIRED' },
    ]);
  });

  it('replaces and removes a numeric value', { timeout: testTimeout }, async () => {
    await driver.query('insert into app.task (id, rank) values (1, 1), (2, 2), (3, 3)');

    await runTwice(await new ReplaceStoredValueCall('app', 'task', 'rank', 1, 10, false).toOp());
    await runTwice(await new RemoveStoredValueCall('app', 'task', 'rank', 3, false).toOp());

    expect(await rows('rank')).toEqual([
      { id: 1, rank: 10 },
      { id: 2, rank: 2 },
      { id: 3, rank: null },
    ]);
  });

  it('removes a text value by setting it to NULL', { timeout: testTimeout }, async () => {
    await driver.query(`insert into app.task (id, state) values (1, 'ARCHIVED'), (2, 'ACTIVE')`);

    await runTwice(
      await new RemoveStoredValueCall('app', 'task', 'state', 'ARCHIVED', false).toOp(),
    );

    expect(await rows('state')).toEqual([
      { id: 1, state: null },
      { id: 2, state: 'ACTIVE' },
    ]);
  });

  it('replaces a value with a quote in it', { timeout: testTimeout }, async () => {
    await driver.query(`insert into app.task (id, state) values (1, 'it''s'), (2, 'its')`);

    await runTwice(
      await new ReplaceStoredValueCall('app', 'task', 'state', "it's", 'it"s', false).toOp(),
    );

    expect(await rows('state')).toEqual([
      { id: 1, state: 'it"s' },
      { id: 2, state: 'its' },
    ]);
  });

  it('replaces and removes a value inside the lists of a list column', {
    timeout: testTimeout,
  }, async () => {
    await driver.query(
      `insert into app.task (id, labels, ranks) values
        (1, '{a,b,a}', '{1,2}'), (2, '{b}', '{2}'), (3, null, null), (4, '{}', '{}')`,
    );

    await runTwice(
      await new ReplaceStoredValueCall('app', 'task', 'labels', 'a', 'z', true).toOp(),
    );
    await runTwice(await new RemoveStoredValueCall('app', 'task', 'labels', 'b', true).toOp());
    await runTwice(await new ReplaceStoredValueCall('app', 'task', 'ranks', 2, 20, true).toOp());

    expect(await rows('labels, ranks')).toEqual([
      { id: 1, labels: '{z,z}', ranks: '{1,20}' },
      { id: 2, labels: '{}', ranks: '{20}' },
      { id: 3, labels: null, ranks: null },
      { id: 4, labels: '{}', ranks: '{}' },
    ]);
  });

  it('deletes the rows that hold a value, and keeps the others', {
    timeout: testTimeout,
  }, async () => {
    await driver.query(
      `insert into app.task (id, state, rank) values (1, 'Bug', 1), (2, 'Feature', 2), (3, null, 3), (4, 'Bug', 4)`,
    );

    await runTwice(await new DeleteRowsCall('app', 'task', 'state', 'Bug').toOp());
    await runTwice(await new DeleteRowsCall('app', 'task', 'rank', 3).toOp());

    expect(await rows('state')).toEqual([{ id: 2, state: 'Feature' }]);
  });

  describe('deleting every row of a table with row-level security on', () => {
    const roles = ['task_member', 'task_owner'] as const;

    async function rowSecurityOn(): Promise<void> {
      await driver.query(`insert into app.task (id, state) values (1, 'seen'), (2, 'hidden')`);
      for (const role of roles) {
        await driver.query(`do $$ begin
          if exists (select 1 from pg_roles where rolname = '${role}') then
            drop owned by ${role};
            drop role ${role};
          end if;
        end $$`);
        await driver.query(`create role ${role} nologin`);
        await driver.query(`grant usage on schema app, prisma to ${role}`);
        await driver.query(`grant all on all tables in schema app, prisma to ${role}`);
        await driver.query(`grant all on all sequences in schema prisma to ${role}`);
        await driver.query(`do $$ begin
          if exists (select 1 from pg_namespace where nspname = '_prisma_dev_wal') then
            grant usage on schema _prisma_dev_wal to ${role};
            grant all on all tables in schema _prisma_dev_wal to ${role};
            grant all on all sequences in schema _prisma_dev_wal to ${role};
          end if;
        end $$`);
      }
      await driver.query('alter table app.task owner to task_owner');
      await driver.query('alter table app.task enable row level security');
    }

    async function runAs(role: (typeof roles)[number] | undefined) {
      const op = await new DeleteEveryRowCall('app', 'task').toOp();
      if (role !== undefined) await driver.query(`set role ${role}`);
      try {
        return await runnerResult(op);
      } finally {
        await driver.query('reset role');
      }
    }

    const stopped = async () => ({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: `Operation deleteEveryRow.task failed during precheck: ${(await new DeleteEveryRowCall('app', 'task').toOp()).precheck[0]?.description}`,
    });
    const unchanged = [
      { id: 1, state: 'seen' },
      { id: 2, state: 'hidden' },
    ];

    it('stops, and changes nothing, for a role whose rows a policy filters', {
      timeout: testTimeout,
    }, async () => {
      await rowSecurityOn();
      const asMember = async (using: string) => {
        await driver.query('drop policy if exists task_seen on app.task');
        await driver.query(`create policy task_seen on app.task to task_member using (${using})`);
        const { code, message } = (await runAs('task_member')).assertNotOk();
        return { code, message };
      };

      expect([await asMember(`state = 'seen'`), await asMember('false')]).toEqual([
        await stopped(),
        await stopped(),
      ]);
      expect(await rows('state')).toEqual(unchanged);
    });

    it('stops, and changes nothing, for the owner when the table forces row-level security', {
      timeout: testTimeout,
    }, async () => {
      await rowSecurityOn();
      await driver.query('alter table app.task force row level security');

      const { code, message } = (await runAs('task_owner')).assertNotOk();

      expect({ code, message }).toEqual(await stopped());
      expect(await rows('state')).toEqual(unchanged);
    });

    it('deletes every row as the owner when the table does not force row-level security', {
      timeout: testTimeout,
    }, async () => {
      await rowSecurityOn();

      (await runAs('task_owner')).assertOk();

      expect(await rows('state')).toEqual([]);
    });

    it('deletes every row as a superuser when the table forces row-level security', {
      timeout: testTimeout,
    }, async () => {
      await rowSecurityOn();
      await driver.query('alter table app.task force row level security');

      (await runAs(undefined)).assertOk();

      expect(await rows('state')).toEqual([]);
    });
  });

  it('finds a table of the unbound namespace on the search path', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create table public.tag (id int primary key, state text)');
    await driver.query(`insert into public.tag (id, state) values (1, 'old'), (2, 'kept')`);

    await runTwice(
      await new ReplaceStoredValueCall(
        UNBOUND_NAMESPACE_ID,
        'tag',
        'state',
        'old',
        'new',
        false,
      ).toOp(),
    );

    expect((await driver.query('select id, state from public.tag order by id')).rows).toEqual([
      { id: 1, state: 'new' },
      { id: 2, state: 'kept' },
    ]);
  });

  it('fails its precheck, and changes nothing, when a value would be removed from a required column', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create table app.code (id int primary key, code text not null)');
    await driver.query(`insert into app.code (id, code) values (1, 'x'), (2, 'y')`);
    const op = await new RemoveStoredValueCall('app', 'code', 'code', 'x', false).toOp();

    expect((await runnerResult(op)).assertNotOk()).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Operation removeStoredValue.code.code.x failed during precheck: ensure column "code" of "code" takes NULL, or no row holds "x" in it',
    });
    expect((await driver.query('select id, code from app.code order by id')).rows).toEqual([
      { id: 1, code: 'x' },
      { id: 2, code: 'y' },
    ]);
  });

  it('removes nothing, and runs nothing, from a required column no row of which holds the value', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create table app.code (id int primary key, code text not null)');
    await driver.query(`insert into app.code (id, code) values (1, 'y')`);

    expect(
      await operationsExecuted(
        await new RemoveStoredValueCall('app', 'code', 'code', 'x', false).toOp(),
      ),
    ).toBe(0);
  });

  it('counts the rows that hold the value, and still reports the failed check, without a count, when the count fails', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create table app.code (id int primary key, code text not null)');
    await driver.query(`insert into app.code (id, code) values (1, 'x')`);
    const op = await new RemoveStoredValueCall('app', 'code', 'code', 'x', false, undefined, {
      namespaceId: asNamespaceId('app'),
      enum: 'Code',
      member: 'X',
    }).toOp();
    const failingCount = new Proxy(driver, {
      get(target, property) {
        if (property === 'query') {
          return (sql: string, params?: readonly unknown[]) =>
            sql.startsWith('SELECT COUNT(*)::int AS rows')
              ? Promise.reject(new Error('canceling statement due to statement timeout'))
              : target.query(sql, params);
        }
        const value: unknown = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const counted = (await runnerResult(op)).assertNotOk();
    const uncounted = (await runnerResult(op, failingCount)).assertNotOk();

    expect({
      counted: { message: counted.message, rows: counted.meta.rowsHoldingValue?.[0]?.rows },
      uncounted: {
        code: uncounted.code,
        message: uncounted.message,
        rowsHoldingValue: uncounted.meta.rowsHoldingValue,
      },
    }).toEqual({
      counted: {
        message:
          '1 row of "code" holds "x" in column "code", which takes no NULL, so the value cannot be removed.',
        rows: 1,
      },
      uncounted: {
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Operation removeStoredValue.code.code.x failed during precheck: ensure column "code" of "code" takes NULL, or no row holds "x" in it',
        rowsHoldingValue: undefined,
      },
    });
    expect((await driver.query('select id, code from app.code order by id')).rows).toEqual([
      { id: 1, code: 'x' },
    ]);
  });
});
