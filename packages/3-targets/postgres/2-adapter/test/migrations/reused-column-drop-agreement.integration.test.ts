import { asNamespaceId, type Contract, coreHash, profileHash } from '@internal/contract/types';
import {
  APP_SPACE_ID,
  type MigrationOperationPolicy,
  planOriginOf,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import type { SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import { createPostgresMigrationPlanner } from '@internal/target-postgres/planner';
import {
  PostgresDatabaseSchemaNode,
  PostgresRlsEnablement,
  PostgresRlsPolicy,
  postgresCreateNamespace,
} from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  emptySchema,
  familyInstance,
  formatRunnerFailure,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  synthEdges,
  testTimeout,
} from './fixtures/runner-fixtures';

const ALL_CLASSES: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

const exact = (name: string) => ({ kind: 'exact' as const, name });
const indexOn = (name: string, expression: string) => ({
  expression,
  naming: exact(name),
  where: undefined,
  unique: false,
  type: undefined,
  options: undefined,
});

const policyOn = (table: string, name: string, using: string) =>
  new PostgresRlsPolicy({
    naming: exact(name),
    tableName: table,
    namespaceId: 'public',
    operation: 'select',
    roles: ['public'],
    using,
    withCheck: undefined,
    permissive: true,
  });

/**
 * `users (id, n)` with a check and an expression index on each column, written as Postgres reprints
 * them so the introspected schema equals the one built from the contract. `field` is the field
 * stored in `n`. `postsPolicyUsing` adds table `posts (id)` with policy `posts_read`.
 */
function contractOf(
  seed: string,
  field: string,
  policyUsing?: string,
  postsPolicyUsing?: string,
  nUnique = false,
): Contract<SqlStorage> {
  const int4 = { dataType: 'pg/int4', codecId: 'pg/int4@1' };
  const policies = [
    ...(policyUsing === undefined ? [] : [['users', 'users_n_read', policyUsing] as const]),
    ...(postsPolicyUsing === undefined ? [] : [['posts', 'posts_read', postsPolicyUsing] as const]),
  ];
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash(seed),
    storage: new SqlStorage({
      storageHash: coreHash(seed),
      namespaces: {
        public: postgresCreateNamespace({
          id: 'public',
          entries: {
            table: {
              users: new StorageTable({
                columns: { id: { ...int4, nullable: false }, n: { ...int4, nullable: true } },
                primaryKey: { columns: ['id'] },
                uniques: nUnique ? [{ columns: ['n'] }] : [],
                indexes: [
                  indexOn('users_n_expr_idx', '(n + 1)'),
                  indexOn('users_id_expr_idx', '(id + 1)'),
                ],
                foreignKeys: [],
                checks: [
                  { naming: exact('users_n_check'), expression: '(n > 0)' },
                  { naming: exact('users_id_check'), expression: '(id > 0)' },
                ],
              }),
              ...(postsPolicyUsing === undefined
                ? {}
                : {
                    posts: new StorageTable({
                      columns: { id: { ...int4, nullable: false } },
                      primaryKey: { columns: ['id'] },
                      uniques: [],
                      indexes: [],
                      foreignKeys: [],
                    }),
                  }),
            },
            policy: Object.fromEntries(
              policies.map(([table, name, using]) => [name, policyOn(table, name, using)]),
            ),
            rls: Object.fromEntries(
              policies.map(([table]) => [
                table,
                new PostgresRlsEnablement({ tableName: table, namespaceId: 'public' }),
              ]),
            ),
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({
      namespaceId: 'public',
      models: {
        User: {
          fields: {
            id: { nullable: false, type: { kind: 'scalar', codecId: 'pg/int4@1' } },
            [field]: { nullable: true, type: { kind: 'scalar', codecId: 'pg/int4@1' } },
          },
          relations: {},
          storage: {
            table: 'users',
            namespaceId: 'public',
            fields: { id: { column: 'id' }, [field]: { column: 'n' } },
          },
        },
        ...(postsPolicyUsing === undefined
          ? {}
          : {
              Post: {
                fields: { id: { nullable: false, type: { kind: 'scalar', codecId: 'pg/int4@1' } } },
                relations: {},
                storage: {
                  table: 'posts',
                  namespaceId: 'public',
                  fields: { id: { column: 'id' } },
                },
              },
            }),
      },
    }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

describe('a reused column drop planned from the contract and from the database', {
  concurrent: false,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver | undefined;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    await database?.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
    for (const schema of ['ext', 'reporting']) {
      await driver.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    }
  }, testTimeout);

  afterEach(async () => {
    await driver?.close();
    driver = undefined;
  }, testTimeout);

  it('drops and adds back the same checks and expression indexes, as `migration plan` and `db update` must', {
    timeout: testTimeout,
  }, async () => {
    const origin = contractOf('reused-column-origin', 'nick');
    const destination = contractOf('reused-column-destination', 'alias');
    await driver!.query(
      `CREATE TABLE public.users (
         id int4 PRIMARY KEY,
         n int4,
         CONSTRAINT users_n_check CHECK (n > 0),
         CONSTRAINT users_id_check CHECK (id > 0)
       )`,
    );
    await driver!.query('CREATE INDEX users_n_expr_idx ON public.users ((n + 1))');
    await driver!.query('CREATE INDEX users_id_expr_idx ON public.users ((id + 1))');

    const labelsPlannedFrom = async (schema: SqlSchemaIRNode) => {
      const planned = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
        contract: destination,
        schema,
        policy: ALL_CLASSES,
        fromContract: origin,
        origin: planOriginOf(origin),
        statements: [],
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
      if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
      return (await Promise.all(planned.plan.operations)).map((op) => op.label);
    };

    const fromContract = await labelsPlannedFrom(
      postgresTargetDescriptor.migrations.contractToSchema(
        origin,
        frameworkComponents,
      ) as SqlSchemaIRNode,
    );
    const fromDatabase = await labelsPlannedFrom(
      (await familyInstance.introspect({ driver: driver! })) as SqlSchemaIRNode,
    );

    expect(fromContract).toEqual([
      'Drop check constraint "users_n_check" on "users"',
      'Drop index "users_n_expr_idx"',
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
      'Add check constraint "users_n_check" on "users"',
      'Create index "users_n_expr_idx" on "users"',
    ]);
    expect(fromDatabase).toEqual(fromContract);
  });

  it('drops and creates again a policy that uses the column, which Postgres will not drop with it, and applies', {
    timeout: testTimeout,
  }, async () => {
    const origin = contractOf('reused-column-policy-origin', 'nick', '(n > 0)');
    const destination = contractOf('reused-column-policy-destination', 'alias', '(n > 0)');
    const planner = createPostgresMigrationPlanner(controlAdapter);
    const planFrom = (
      from: Contract<SqlStorage> | null,
      to: Contract<SqlStorage>,
      schema: SqlSchemaIRNode,
    ) => {
      const planned = planner.plan({
        contract: to,
        schema,
        policy: ALL_CLASSES,
        fromContract: from,
        origin: planOriginOf(from),
        statements: [],
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
      if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
      return planned.plan;
    };
    const execute = async (plan: ReturnType<typeof planFrom>, contract: Contract<SqlStorage>) => {
      const result = await postgresTargetDescriptor.createRunner(familyInstance).execute({
        driver: driver!,
        perSpaceOptions: [
          {
            space: APP_SPACE_ID,
            plan,
            migrationEdges: synthEdges(plan),
            driver: driver!,
            destinationContract: contract,
            policy: ALL_CLASSES,
            frameworkComponents,
          },
        ],
      });
      if (!result.ok) throw new Error(formatRunnerFailure(result.failure));
    };
    await execute(planFrom(null, origin, emptySchema), origin);

    const reused = planFrom(
      origin,
      destination,
      (await familyInstance.introspect({ driver: driver! })) as SqlSchemaIRNode,
    );
    const labels = (await Promise.all(reused.operations)).map((op) => op.label);
    await execute(reused, destination);

    expect(labels.slice(0, 2)).toEqual([
      'Drop RLS policy "users_n_read" on "users"',
      'Drop check constraint "users_n_check" on "users"',
    ]);
    const policies = await driver!.query<{ policyname: string }>(
      "SELECT policyname FROM pg_policies WHERE tablename = 'users'",
    );
    expect(policies.rows).toEqual([{ policyname: 'users_n_read' }]);
  });

  it('drops and creates again a policy of another table that uses the column, as Postgres prints it, and applies', {
    timeout: testTimeout,
  }, async () => {
    const postsRead = '(EXISTS ( SELECT 1\n   FROM users\n  WHERE (users.n > 0)))';
    const origin = contractOf('reused-column-posts-origin', 'nick', undefined, postsRead);
    const destination = contractOf(
      'reused-column-posts-destination',
      'alias',
      undefined,
      postsRead,
    );
    const planner = createPostgresMigrationPlanner(controlAdapter);
    const planFrom = (
      from: Contract<SqlStorage> | null,
      to: Contract<SqlStorage>,
      schema: SqlSchemaIRNode,
    ) => {
      const planned = planner.plan({
        contract: to,
        schema,
        policy: ALL_CLASSES,
        fromContract: from,
        origin: planOriginOf(from),
        statements: [],
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
      if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
      return planned.plan;
    };
    const labelsOf = async (plan: ReturnType<typeof planFrom>) =>
      (await Promise.all(plan.operations)).map((op) => op.label);
    const introspected = async () =>
      (await familyInstance.introspect({ driver: driver! })) as SqlSchemaIRNode;
    const execute = async (plan: ReturnType<typeof planFrom>, contract: Contract<SqlStorage>) => {
      const result = await postgresTargetDescriptor.createRunner(familyInstance).execute({
        driver: driver!,
        perSpaceOptions: [
          {
            space: APP_SPACE_ID,
            plan,
            migrationEdges: synthEdges(plan),
            driver: driver!,
            destinationContract: contract,
            policy: ALL_CLASSES,
            frameworkComponents,
          },
        ],
      });
      if (!result.ok) throw new Error(formatRunnerFailure(result.failure));
    };
    await execute(planFrom(null, origin, emptySchema), origin);
    expect(await labelsOf(planFrom(origin, origin, await introspected()))).toEqual([]);

    const fromContract = await labelsOf(
      planFrom(
        origin,
        destination,
        postgresTargetDescriptor.migrations.contractToSchema(
          origin,
          frameworkComponents,
        ) as SqlSchemaIRNode,
      ),
    );
    const reused = planFrom(origin, destination, await introspected());
    expect(fromContract).toEqual([
      'Drop RLS policy "posts_read" on "posts"',
      'Drop check constraint "users_n_check" on "users"',
      'Drop index "users_n_expr_idx"',
      'Drop column "n" from "users"',
      'Add column "n" to "users"',
      'Add check constraint "users_n_check" on "users"',
      'Create index "users_n_expr_idx" on "users"',
      'Create RLS policy "posts_read" on "posts"',
    ]);
    expect(await labelsOf(reused)).toEqual(fromContract);
    await execute(reused, destination);

    const policies = await driver!.query<{ policyname: string }>(
      "SELECT policyname FROM pg_policies WHERE tablename = 'posts'",
    );
    expect(policies.rows).toEqual([{ policyname: 'posts_read' }]);
  });
  it('reads every object that keeps Postgres from dropping a column, and none that the drop removes by itself', {
    timeout: testTimeout,
  }, async () => {
    for (const statement of [
      `CREATE TABLE public.users (
         id int4 PRIMARY KEY,
         n int4 CONSTRAINT users_n_key UNIQUE,
         g int4 GENERATED ALWAYS AS (n + 1) STORED,
         CONSTRAINT users_n_check CHECK (n > 0)
       )`,
      'CREATE INDEX users_n_expr_idx ON public.users ((n + 1))',
      'CREATE STATISTICS users_stats ON n, id FROM public.users',
      'CREATE TABLE public.local_posts (id int4 PRIMARY KEY, user_n int4 REFERENCES public.users (n))',
      'ALTER TABLE public.local_posts ENABLE ROW LEVEL SECURITY',
      'CREATE POLICY local_posts_read ON public.local_posts FOR SELECT USING (EXISTS (SELECT 1 FROM public.users WHERE users.n > 0))',
      'CREATE SCHEMA ext',
      'CREATE TABLE ext.posts (id int4 PRIMARY KEY, author_n int4 REFERENCES public.users (n))',
      'ALTER TABLE ext.posts ENABLE ROW LEVEL SECURITY',
      'CREATE POLICY posts_read ON ext.posts FOR SELECT USING (EXISTS (SELECT 1 FROM public.users WHERE users.n > 0))',
      'CREATE RULE posts_rule AS ON INSERT TO ext.posts WHERE (SELECT count(*) FROM public.users WHERE users.n > 0) > 0 DO ALSO NOTHING',
      'CREATE RULE users_rule AS ON INSERT TO public.users WHERE NEW.n > 0 DO ALSO NOTHING',
      'CREATE VIEW ext.user_names AS SELECT n FROM public.users',
      'CREATE MATERIALIZED VIEW ext.user_names_saved AS SELECT n FROM public.users',
      'CREATE FUNCTION public.unchanged() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$',
      'CREATE TRIGGER users_n_trg BEFORE UPDATE OF n ON public.users FOR EACH ROW EXECUTE FUNCTION public.unchanged()',
    ]) {
      await driver!.query(statement);
    }

    const schema = await familyInstance.introspect({ driver: driver! });
    PostgresDatabaseSchemaNode.assert(schema);

    expect(schema.namespaces['public']?.tables['users']?.columnDependents).toEqual([
      {
        column: 'n',
        kind: 'materialized view',
        name: 'user_names_saved',
        identity: 'ext.user_names_saved',
        policyOn: undefined,
      },
      {
        column: 'n',
        kind: 'policy',
        name: 'posts_read',
        identity: 'posts_read on ext.posts',
        policyOn: { schemaName: 'ext', table: 'posts' },
      },
      {
        column: 'n',
        kind: 'rule',
        name: 'posts_rule',
        identity: 'posts_rule on ext.posts',
        policyOn: undefined,
      },
      {
        column: 'n',
        kind: 'rule',
        name: 'users_rule',
        identity: 'users_rule on public.users',
        policyOn: undefined,
      },
      {
        column: 'n',
        kind: 'table column',
        name: 'g',
        identity: 'public.users.g',
        policyOn: undefined,
      },
      {
        column: 'n',
        kind: 'table constraint',
        name: 'local_posts_user_n_fkey',
        identity: 'local_posts_user_n_fkey on public.local_posts',
        policyOn: undefined,
      },
      {
        column: 'n',
        kind: 'table constraint',
        name: 'posts_author_n_fkey',
        identity: 'posts_author_n_fkey on ext.posts',
        policyOn: undefined,
      },
      {
        column: 'n',
        kind: 'trigger',
        name: 'users_n_trg',
        identity: 'users_n_trg on public.users',
        policyOn: undefined,
      },
      {
        column: 'n',
        kind: 'view',
        name: 'user_names',
        identity: 'ext.user_names',
        policyOn: undefined,
      },
    ]);
  });

  it('reads a policy that uses the column when its table is one the connecting role cannot see', {
    timeout: testTimeout,
  }, async () => {
    for (const statement of [
      'CREATE TABLE public.users (id int4 PRIMARY KEY, n int4)',
      'CREATE TABLE public.secret (id int4 PRIMARY KEY)',
      'ALTER TABLE public.secret ENABLE ROW LEVEL SECURITY',
      'CREATE POLICY secret_read ON public.secret FOR SELECT USING (EXISTS (SELECT 1 FROM public.users WHERE users.n > 0))',
      'CREATE ROLE users_only_reader NOLOGIN',
      'GRANT USAGE ON SCHEMA public TO users_only_reader',
      'GRANT SELECT ON public.users TO users_only_reader',
    ]) {
      await driver!.query(statement);
    }

    try {
      await driver!.query('SET ROLE users_only_reader');
      const schema = await familyInstance.introspect({ driver: driver! });
      PostgresDatabaseSchemaNode.assert(schema);

      expect(Object.keys(schema.namespaces['public']?.tables ?? {})).not.toContain('secret');
      expect(schema.namespaces['public']?.tables['users']?.columnDependents).toEqual([
        {
          column: 'n',
          kind: 'policy',
          name: 'secret_read',
          identity: 'secret_read on public.secret',
          policyOn: { schemaName: 'public', table: 'secret' },
        },
      ]);
    } finally {
      await driver!.query('RESET ROLE');
      await driver!.query('DROP OWNED BY users_only_reader');
      await driver!.query('DROP ROLE users_only_reader');
    }
  });

  it.each([
    [
      'a policy of a table in a schema the plan does not read',
      [
        'CREATE SCHEMA ext',
        'CREATE TABLE ext.audit (id int4 PRIMARY KEY)',
        'ALTER TABLE ext.audit ENABLE ROW LEVEL SECURITY',
        'CREATE POLICY audit_read ON ext.audit FOR SELECT USING (EXISTS (SELECT 1 FROM public.users WHERE users.n > 0))',
      ],
      'row-level security policy "audit_read" of table "ext.audit" uses it, and the contract does not declare table "ext.audit"',
      false,
    ],
    [
      'a view in any schema',
      ['CREATE SCHEMA reporting', 'CREATE VIEW reporting.user_names AS SELECT n FROM public.users'],
      'view "reporting.user_names" uses it and would stop the drop',
      false,
    ],
    [
      'a foreign key from a table no contract declares',
      [
        'ALTER TABLE public.users ADD CONSTRAINT users_n_key UNIQUE (n)',
        'CREATE SCHEMA ext',
        'CREATE TABLE ext.posts (id int4 PRIMARY KEY, author_n int4 REFERENCES public.users (n))',
      ],
      'table constraint "posts_author_n_fkey on ext.posts" uses it and would stop the drop',
      true,
    ],
  ])(
    'refuses to drop the column when %s uses it, as the database records, and plans the rename that keeps it',
    {
      timeout: testTimeout,
    },
    async (_, statements, reason, nUnique) => {
      const origin = contractOf(
        'reused-column-unread-origin',
        'nick',
        undefined,
        undefined,
        nUnique,
      );
      const destination = contractOf(
        'reused-column-unread-destination',
        'alias',
        undefined,
        undefined,
        nUnique,
      );
      await driver!.query(
        `CREATE TABLE public.users (
         id int4 PRIMARY KEY,
         n int4,
         CONSTRAINT users_n_check CHECK (n > 0),
         CONSTRAINT users_id_check CHECK (id > 0)
       )`,
      );
      await driver!.query('CREATE INDEX users_n_expr_idx ON public.users ((n + 1))');
      await driver!.query('CREATE INDEX users_id_expr_idx ON public.users ((id + 1))');
      for (const statement of statements) await driver!.query(statement);
      const schema = (await familyInstance.introspect({ driver: driver! })) as SqlSchemaIRNode;
      const planFromDatabase = (statementsGiven: readonly ResolvedMigrationStatement[]) =>
        createPostgresMigrationPlanner(controlAdapter).plan({
          contract: destination,
          schema,
          policy: ALL_CLASSES,
          fromContract: origin,
          origin: null,
          statements: statementsGiven,
          frameworkComponents,
          spaceId: APP_SPACE_ID,
          snapshotsImportPath: '../../snapshots',
        });

      expect(planFromDatabase([])).toMatchObject({
        kind: 'failure',
        conflicts: [{ summary: `Cannot drop column "users"."n": ${reason}` }],
      });
      const renamed = planFromDatabase([
        {
          kind: 'rename',
          entity: 'field',
          from: { namespaceId: asNamespaceId('public'), model: 'User', field: 'nick' },
          to: { namespaceId: asNamespaceId('public'), model: 'User', field: 'alias' },
        },
      ]);
      if (renamed.kind !== 'success') throw new Error(JSON.stringify(renamed.conflicts));
      expect(await Promise.all(renamed.plan.operations)).toEqual([]);
    },
  );
});
