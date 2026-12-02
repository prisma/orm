/**
 * Removing a field whose column a new field reuses drops the column. On SQLite a view or a trigger
 * that names the column makes that drop fail, and a table rebuild drops the table's own triggers,
 * so the plan read from the database refuses the drop and offers the rename instead.
 */
import { asNamespaceId, type Contract, coreHash, profileHash } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/control';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
  planOriginOf,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { createSqliteMigrationPlanner } from '@internal/target-sqlite/planner';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { applicationDomainOf, timeouts } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createTestDatabase,
  emptySchema,
  familyInstance,
  formatRunnerFailure,
  frameworkComponents,
  sqliteTargetDescriptor,
  synthEdges,
  type TestDatabase,
} from './fixtures/runner-fixtures';

const FULL_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

/**
 * `users (id, n, email)` and `logs (msg)`; `field` is stored in `n`. With `indexed`, an index names
 * `n`, so SQLite drops it by rebuilding `users`.
 */
function contractOf(seed: string, field: string, indexed: boolean): Contract<SqlStorage> {
  const text = { dataType: 'sqlite/text', codecId: 'sqlite/text@1' };
  const scalar = { kind: 'scalar' as const, codecId: 'sqlite/text@1' };
  return {
    target: 'sqlite',
    targetFamily: 'sql',
    profileHash: profileHash(seed),
    storage: new SqlStorage({
      storageHash: coreHash(seed),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: {
              users: new StorageTable({
                columns: {
                  id: { ...text, nullable: false },
                  n: { ...text, nullable: true },
                  email: { ...text, nullable: true },
                },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: indexed
                  ? [
                      {
                        columns: ['n'],
                        naming: { kind: 'exact', name: 'users_n_idx' },
                        where: undefined,
                        unique: false,
                        type: undefined,
                        options: undefined,
                      },
                    ]
                  : [],
                foreignKeys: [],
              }),
              logs: new StorageTable({
                columns: { msg: { ...text, nullable: false } },
                primaryKey: { columns: ['msg'] },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              }),
            },
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({
      namespaceId: UNBOUND_NAMESPACE_ID,
      models: {
        User: {
          fields: {
            id: { nullable: false, type: scalar },
            [field]: { nullable: true, type: scalar },
            email: { nullable: true, type: scalar },
          },
          relations: {},
          storage: {
            table: 'users',
            namespaceId: UNBOUND_NAMESPACE_ID,
            fields: { id: { column: 'id' }, [field]: { column: 'n' }, email: { column: 'email' } },
          },
        },
        Log: {
          fields: { msg: { nullable: false, type: scalar } },
          relations: {},
          storage: {
            table: 'logs',
            namespaceId: UNBOUND_NAMESPACE_ID,
            fields: { msg: { column: 'msg' } },
          },
        },
      },
    }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

const renameNick: ResolvedMigrationStatement = {
  kind: 'rename',
  entity: 'field',
  from: { namespaceId: asNamespaceId(UNBOUND_NAMESPACE_ID), model: 'User', field: 'nick' },
  to: { namespaceId: asNamespaceId(UNBOUND_NAMESPACE_ID), model: 'User', field: 'alias' },
};

describe('SQLite reused column that a view or trigger names', {
  timeout: timeouts.databaseOperation,
}, () => {
  let testDb: TestDatabase;

  beforeEach(async () => {
    testDb = await createTestDatabase();
  });

  afterEach(() => {
    testDb?.cleanup();
  });

  const query = (sql: string) => testDb.driver.query(sql);

  async function createOrigin(origin: Contract<SqlStorage>) {
    const created = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
      contract: origin,
      schema: emptySchema,
      policy: INIT_ADDITIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (created.kind !== 'success') throw new Error(JSON.stringify(created.conflicts));
    const executed = await sqliteTargetDescriptor.createRunner(familyInstance).execute({
      driver: testDb.driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: created.plan,
          migrationEdges: synthEdges(created.plan),
          driver: testDb.driver,
          destinationContract: origin,
          policy: FULL_POLICY,
          frameworkComponents,
        },
      ],
    });
    if (!executed.ok) throw new Error(formatRunnerFailure(executed.failure));
  }

  async function planFromDatabase(indexed: boolean, created: readonly string[]) {
    const origin = contractOf('reused-dependents-origin', 'nick', indexed);
    const destination = contractOf('reused-dependents-destination', 'alias', indexed);
    await createOrigin(origin);
    for (const statement of created) await query(statement);
    const schema = await familyInstance.introspect({ driver: testDb.driver, contract: origin });
    return (statements: readonly ResolvedMigrationStatement[]) =>
      sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
        contract: destination,
        schema,
        policy: FULL_POLICY,
        fromContract: origin,
        origin: null,
        statements,
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
  }

  it.each([
    [
      'a view that names the column',
      false,
      ['create view "user_names" as select n from users'],
      'view "user_names" uses it and would stop the drop',
    ],
    [
      "another table's trigger that names the column",
      false,
      [`create trigger "logs_touch" after insert on logs begin update users set n = 'y'; end`],
      'trigger "logs_touch" uses it, and would no longer work after the drop',
    ],
    [
      "the table's own trigger that names the column",
      false,
      [
        'create trigger "users_audit" after update on users begin insert into logs values (new.n); end',
      ],
      'trigger "users_audit" uses it and would stop the drop',
    ],
    [
      "the table's own trigger that fires on updates of the column",
      false,
      [
        'create trigger "users_touch" after update of n on users begin insert into logs values (new.email); end',
      ],
      'trigger "users_touch" fires on updates of it, and would no longer work after the drop',
    ],
    [
      'a view of the table that a rebuild breaks',
      true,
      ['create view "user_emails" as select email from users'],
      'view "user_emails" names table "users", which SQLite rebuilds to drop the column, so "user_emails" would stop the drop',
    ],
    [
      "the table's own trigger, which a rebuild drops",
      true,
      [
        'create trigger "users_audit" after insert on users begin insert into logs values (new.email); end',
      ],
      'trigger "users_audit" on table "users" would be dropped with it, and your contract does not create it again',
    ],
  ])(
    'refuses to drop the column when %s, and plans the rename it offers',
    async (_, indexed, created, reason) => {
      const plan = await planFromDatabase(indexed, created);

      expect(plan([])).toMatchObject({
        kind: 'failure',
        conflicts: [{ summary: `Cannot drop column "users"."n": ${reason}` }],
      });
      const renamed = plan([renameNick]);
      if (renamed.kind !== 'success') throw new Error(JSON.stringify(renamed.conflicts));
      expect(await Promise.all(renamed.plan.operations)).toEqual([]);
    },
  );

  it('drops the column in place when a view and a trigger name only other columns', async () => {
    const plan = await planFromDatabase(false, [
      'create view "user_emails" as select email from users',
      'create trigger "users_audit" after insert on users begin insert into logs values (new.email); end',
    ]);

    const planned = plan([]);
    if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
    expect((await Promise.all(planned.plan.operations)).map((op) => op.label)).toEqual([
      'Drop column "n" from "users"',
      'Add column n on users',
    ]);
  });

  describe('planned from the contracts, which show no triggers', () => {
    async function applyPlannedFromContracts(indexed: boolean, created: readonly string[]) {
      const origin = contractOf('reused-dependents-origin', 'nick', indexed);
      const destination = contractOf('reused-dependents-destination', 'alias', indexed);
      await createOrigin(origin);
      await query(`insert into users (id, n, email) values ('1', 'x', 'a@example.com')`);
      for (const statement of created) await query(statement);
      const planned = createSqliteMigrationPlanner(controlAdapter).plan({
        contract: destination,
        schema: sqliteTargetDescriptor.migrations.contractToSchema(origin, frameworkComponents),
        policy: FULL_POLICY,
        fromContract: origin,
        origin: planOriginOf(origin),
        statements: [],
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
      if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
      return sqliteTargetDescriptor.createRunner(familyInstance).execute({
        driver: testDb.driver,
        perSpaceOptions: [
          {
            space: APP_SPACE_ID,
            plan: planned.plan,
            migrationEdges: synthEdges(planned.plan),
            driver: testDb.driver,
            destinationContract: destination,
            policy: FULL_POLICY,
            frameworkComponents,
          },
        ],
      });
    }

    async function database() {
      return {
        rows: (await query('select id, n, email from users')).rows,
        indexes: (
          await query(
            `select name from pragma_index_list('users') where origin = 'c' order by name`,
          )
        ).rows,
        triggers: (await query(`select name from sqlite_master where type = 'trigger'`)).rows,
      };
    }

    it.each([
      [
        "another table's trigger that names the column, which an in-place drop leaves broken",
        false,
        `create trigger "logs_touch" after insert on logs begin update users set n = 'y'; end`,
        'logs_touch',
        'Cannot drop column "n" from "users": trigger "logs_touch" names it',
      ],
      [
        "the table's own trigger that fires on updates of the column",
        false,
        'create trigger "users_touch" after update of n on users begin insert into logs values (new.email); end',
        'users_touch',
        'Cannot drop column "n" from "users": trigger "users_touch" names it',
      ],
      [
        "the table's own trigger, which a rebuild drops",
        true,
        'create trigger "users_audit" after insert on users begin insert into logs values (new.email); end',
        'users_audit',
        'Cannot recreate table "users" without column "n": trigger "users_audit" is on it, and the rebuild would drop it',
      ],
    ])(
      'stops the drop before it runs when the database has %s, and changes nothing',
      async (_, indexed, created, trigger, summary) => {
        const result = await applyPlannedFromContracts(indexed, [created]);

        expect(result.ok ? undefined : result.failure).toMatchObject({
          code: 'MIGRATION.PRECHECK_FAILED',
          message: summary,
          why: expect.stringContaining('plan the migration again and answer with --rename'),
          meta: { triggers: [trigger] },
        });
        expect(await database()).toEqual({
          rows: [{ id: '1', n: 'x', email: 'a@example.com' }],
          indexes: indexed ? [{ name: 'users_n_idx' }] : [],
          triggers: [{ name: trigger }],
        });
      },
    );

    it('drops the column in place when the only trigger names other columns', async () => {
      const result = await applyPlannedFromContracts(false, [
        'create trigger "users_audit" after insert on users begin insert into logs values (new.email); end',
      ]);

      if (!result.ok) throw new Error(formatRunnerFailure(result.failure));
      expect(await database()).toEqual({
        rows: [{ id: '1', n: null, email: 'a@example.com' }],
        indexes: [],
        triggers: [{ name: 'users_audit' }],
      });
    });
  });
});
