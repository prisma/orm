/**
 * Removing a field whose column a new field reuses rebuilds the table when an index names the
 * column, since SQLite cannot drop such a column in place. The rebuild does not create again an
 * index it cannot create as it was.
 */
import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/control';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
  planOriginOf,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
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

/** `users (id, n, email)` with an index on `n`; `field` is stored in `n`. */
function contractOf(seed: string, field: string): Contract<SqlStorage> {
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
                  email: { ...text, nullable: false },
                },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: [
                  {
                    columns: ['n'],
                    naming: { kind: 'exact', name: 'users_n_idx' },
                    where: undefined,
                    unique: false,
                    type: undefined,
                    options: undefined,
                  },
                ],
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
            email: { nullable: false, type: scalar },
          },
          relations: {},
          storage: {
            table: 'users',
            namespaceId: UNBOUND_NAMESPACE_ID,
            fields: { id: { column: 'id' }, [field]: { column: 'n' }, email: { column: 'email' } },
          },
        },
      },
    }),
    requiredCapabilities: {},
    extensions: {},
    meta: {},
  };
}

describe('SQLite rebuild of a table without a reused column', {
  timeout: timeouts.databaseOperation,
}, () => {
  let testDb: TestDatabase;

  beforeEach(() => {
    testDb = createTestDatabase();
  });

  afterEach(() => {
    testDb?.cleanup();
  });

  const query = (sql: string) => testDb.driver.query(sql);

  async function plan(from: Contract<SqlStorage> | null, to: Contract<SqlStorage>) {
    const planned = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
      contract: to,
      schema:
        from === null
          ? emptySchema
          : await familyInstance.introspect({ driver: testDb.driver, contract: from }),
      policy: from === null ? INIT_ADDITIVE_POLICY : FULL_POLICY,
      fromContract: from,
      origin: from === null ? null : planOriginOf(from),
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
    return planned.plan;
  }

  async function apply(planned: Awaited<ReturnType<typeof plan>>, contract: Contract<SqlStorage>) {
    const executed = await sqliteTargetDescriptor.createRunner(familyInstance).execute({
      driver: testDb.driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan: planned,
          migrationEdges: synthEdges(planned),
          driver: testDb.driver,
          destinationContract: contract,
          policy: FULL_POLICY,
          frameworkComponents,
        },
      ],
    });
    if (!executed.ok) throw new Error(formatRunnerFailure(executed.failure));
  }

  const origin = contractOf('reused-rebuild-origin', 'nick');
  const destination = contractOf('reused-rebuild-destination', 'alias');

  it.each([
    ['a unique index', 'create unique index "users_email_key" on "users" (email)'],
    [
      'a partial index',
      `create index "users_email_key" on "users" (email) where email = 'a@example.com'`,
    ],
  ])(
    'does not create again, without its flags, %s the database has and no contract declares',
    async (_, created) => {
      await apply(await plan(null, origin), origin);
      await query(
        `insert into "users" (id, n, email) values ('1', 'x', 'a@example.com'), ('2', 'y', 'b@example.com')`,
      );
      await query(created);

      const reused = await plan(origin, destination);
      const operations = await Promise.all(reused.operations);
      expect(operations.map((op) => op.label)).toEqual([
        'Recreate table users without column n',
        'Add column n on users',
        'Create index users_n_idx on users',
      ]);
      expect(operations[0]?.execute.map(({ sql }) => sql).join('\n')).not.toContain(
        'users_email_key',
      );
      await apply(reused, destination);

      expect(
        (
          await query(
            `select name from pragma_index_list('users') where origin = 'c' order by name`,
          )
        ).rows,
      ).toEqual([{ name: 'users_n_idx' }]);
      expect((await query('select id, n, email from "users" order by id')).rows).toEqual([
        { id: '1', n: null, email: 'a@example.com' },
        { id: '2', n: null, email: 'b@example.com' },
      ]);
    },
  );
});
