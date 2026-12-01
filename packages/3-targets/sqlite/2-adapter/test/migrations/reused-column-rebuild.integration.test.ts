/**
 * Removing a field whose column a new field reuses rebuilds the table when an index names the
 * column, since SQLite cannot drop such a column in place. The rebuild creates again the indexes it
 * keeps, unique ones as unique. A partial or expression index, whose predicate or expression
 * introspection cannot read, the plan drops in its own step before the rebuild or the in-place drop.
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

const nIndex = {
  columns: ['n'],
  naming: { kind: 'exact' as const, name: 'users_n_idx' },
  where: undefined,
  unique: false,
  type: undefined,
  options: undefined,
};

const emailUniqueIndex = {
  columns: ['email'],
  naming: { kind: 'exact' as const, name: 'users_email_key' },
  where: undefined,
  unique: true,
  type: undefined,
  options: undefined,
};

/** `users (id, n, email)` with `indexes`, by default one on `n`; `field` is stored in `n`. */
function contractOf(
  seed: string,
  field: string,
  indexes: readonly (typeof nIndex)[] = [nIndex],
): Contract<SqlStorage> {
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
                indexes,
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

  beforeEach(async () => {
    testDb = await createTestDatabase();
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

  async function planWithUndeclaredIndex(
    created: string,
    from: Contract<SqlStorage> = origin,
    to: Contract<SqlStorage> = destination,
  ) {
    await apply(await plan(null, from), from);
    await query(
      `insert into "users" (id, n, email) values ('1', 'x', 'a@example.com'), ('2', 'y', 'b@example.com')`,
    );
    await query(created);
    const reused = await plan(from, to);
    return { reused, operations: await Promise.all(reused.operations) };
  }

  async function expectOnlyDeclaredIndexAndRows() {
    expect(
      (await query(`select name from pragma_index_list('users') where origin = 'c' order by name`))
        .rows,
    ).toEqual([{ name: 'users_n_idx' }]);
    expect((await query('select id, n, email from "users" order by id')).rows).toEqual([
      { id: '1', n: null, email: 'a@example.com' },
      { id: '2', n: null, email: 'b@example.com' },
    ]);
  }

  it('creates again, unique, a unique index no contract declares, which the diff then drops', async () => {
    const { reused, operations } = await planWithUndeclaredIndex(
      'create unique index "users_email_key" on "users" (email)',
    );
    expect(operations.map((op) => op.label)).toEqual([
      'Recreate table users without column n',
      'Add column n on users',
      'Create index users_n_idx on users',
      'Drop index users_email_key on users',
    ]);
    expect(operations[0]?.execute.map(({ sql }) => sql)).toContain(
      'CREATE UNIQUE INDEX "users_email_key" ON "users" ("email")',
    );
    await apply(reused, destination);
    await expectOnlyDeclaredIndexAndRows();
  });

  it('drops before the rebuild a partial index no contract declares', async () => {
    const { reused, operations } = await planWithUndeclaredIndex(
      `create index "users_email_key" on "users" (email) where email = 'a@example.com'`,
    );
    expect(operations.map((op) => op.label)).toEqual([
      'Drop index users_email_key on users',
      'Recreate table users without column n',
      'Add column n on users',
      'Create index users_n_idx on users',
    ]);
    expect(operations[1]?.execute.map(({ sql }) => sql).join('\n')).not.toContain(
      'users_email_key',
    );
    await apply(reused, destination);
    await expectOnlyDeclaredIndexAndRows();
  });

  it.each([
    ['a unique', 'create unique index "users_email_lower_key" on "users" (lower(email))'],
    ['a plain', 'create index "users_email_lower_key" on "users" (lower(email))'],
  ])('drops before the rebuild %s expression index no contract declares', async (_, created) => {
    const { reused, operations } = await planWithUndeclaredIndex(created);
    expect(operations.map((op) => op.label)).toEqual([
      'Drop index users_email_lower_key on users',
      'Recreate table users without column n',
      'Add column n on users',
      'Create index users_n_idx on users',
    ]);
    expect(operations[1]?.execute.map(({ sql }) => sql).join('\n')).not.toContain(
      'users_email_lower_key',
    );
    await apply(reused, destination);
    await expectOnlyDeclaredIndexAndRows();
  });

  it('keeps a declared unique index unique through the rebuild', async () => {
    const declaredOrigin = contractOf('reused-unique-origin', 'nick', [nIndex, emailUniqueIndex]);
    const declaredDestination = contractOf('reused-unique-destination', 'alias', [
      nIndex,
      emailUniqueIndex,
    ]);
    await apply(await plan(null, declaredOrigin), declaredOrigin);
    await query(
      `insert into "users" (id, n, email) values ('1', 'x', 'a@example.com'), ('2', 'y', 'b@example.com')`,
    );

    await apply(await plan(declaredOrigin, declaredDestination), declaredDestination);

    expect(
      (
        await query(
          `select name, "unique" from pragma_index_list('users') where origin = 'c' order by name`,
        )
      ).rows,
    ).toEqual([
      { name: 'users_email_key', unique: 1 },
      { name: 'users_n_idx', unique: 0 },
    ]);
    await expect(
      query(`insert into "users" (id, email) values ('3', 'a@example.com')`),
    ).rejects.toThrow(/UNIQUE constraint failed/);
    expect((await query('select id, n, email from "users" order by id')).rows).toEqual([
      { id: '1', n: null, email: 'a@example.com' },
      { id: '2', n: null, email: 'b@example.com' },
    ]);
  });

  it.each([
    ['an expression', 'users_n_lower', `create index "users_n_lower" on "users" (lower(n))`],
    [
      'a partial',
      'users_email_n',
      `create index "users_email_n" on "users" (email) where n is not null`,
    ],
  ])('drops before the in-place drop %s index that names the column', async (_, index, created) => {
    const unindexedOrigin = contractOf('reused-in-place-origin', 'nick', []);
    const unindexedDestination = contractOf('reused-in-place-destination', 'alias', []);
    const { reused, operations } = await planWithUndeclaredIndex(
      created,
      unindexedOrigin,
      unindexedDestination,
    );
    expect(operations.map((op) => op.label)).toEqual([
      `Drop index ${index} on users`,
      'Drop column "n" from "users"',
      'Add column n on users',
    ]);
    await apply(reused, unindexedDestination);
    expect(
      (await query(`select name from pragma_index_list('users') where origin = 'c'`)).rows,
    ).toEqual([]);
    expect((await query('select id, n, email from "users" order by id')).rows).toEqual([
      { id: '1', n: null, email: 'a@example.com' },
      { id: '2', n: null, email: 'b@example.com' },
    ]);
  });
});
