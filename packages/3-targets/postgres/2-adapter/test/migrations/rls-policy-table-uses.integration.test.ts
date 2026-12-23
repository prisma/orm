import { coreHash, profileHash } from '@internal/contract/types';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage } from '@internal/sql-contract/types';
import {
  PostgresDatabaseSchemaNode,
  postgresCreateNamespace,
} from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  familyInstance,
  formatRunnerFailure,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  synthEdges,
  testTimeout,
} from './fixtures/runner-fixtures';

const DESTRUCTIVE = { allowedOperationClasses: ['additive', 'widening', 'destructive'] } as const;

function contractDeclaring(tables: Readonly<Record<string, readonly string[]>>) {
  return {
    target: 'postgres' as const,
    targetFamily: 'sql' as const,
    profileHash: profileHash('rls-policy-table-uses'),
    storage: new SqlStorage({
      storageHash: coreHash('rls-policy-table-uses'),
      namespaces: Object.fromEntries(
        Object.entries(tables).map(([id, names]) => [
          id,
          postgresCreateNamespace({
            id,
            entries: {
              table: Object.fromEntries(
                names.map((name) => [
                  name,
                  {
                    columns: {
                      id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
                    },
                    primaryKey: { columns: ['id'] },
                    uniques: [],
                    indexes: [],
                    foreignKeys: [],
                  },
                ]),
              ),
            },
          }),
        ]),
      ),
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

describe('policies that use another table', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
  }, testTimeout);

  afterAll(async () => {
    if (driver) await driver.close();
    if (database) await database.close();
  }, testTimeout);

  beforeEach(async () => {
    await driver.query('drop schema if exists enums cascade');
    await resetDatabase(driver);
    await driver.query('create table public.kept (id int4 primary key)');
    await driver.query('create table public.dependee (id int4 primary key)');
  }, testTimeout);

  async function planFor(tables: Readonly<Record<string, readonly string[]>>) {
    const contract = contractDeclaring(tables);
    const schema = await familyInstance.introspect({ driver, contract });
    const planner = postgresTargetDescriptor.createPlanner(controlAdapter);
    const result = planner.plan({
      contract,
      schema,
      policy: DESTRUCTIVE,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    return { contract, schema, result };
  }

  async function applyAndListTables(): Promise<readonly string[]> {
    const { contract, result } = await planFor({ public: ['kept'] });
    if (result.kind !== 'success') {
      throw new Error(`expected a plan, got ${JSON.stringify(result)}`);
    }
    const runner = postgresTargetDescriptor.createRunner(familyInstance);
    const executed = await runner.execute({
      driver,
      perSpaceOptions: [
        {
          space: result.plan.spaceId ?? APP_SPACE_ID,
          plan: result.plan,
          migrationEdges: synthEdges(result.plan),
          driver,
          destinationContract: contract,
          policy: DESTRUCTIVE,
          frameworkComponents,
        },
      ],
    });
    if (!executed.ok) throw new Error(formatRunnerFailure(executed.failure));

    const remaining = await driver.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' order by tablename",
    );
    return remaining.rows.map((row) => row.tablename);
  }

  it('introspects the tables a policy uses', { timeout: testTimeout }, async () => {
    await driver.query('create table public.dependent (id int4 primary key)');
    await driver.query(
      'create policy dependent_read on public.dependent using (exists (select 1 from public.dependee))',
    );

    const { schema } = await planFor({ public: ['kept', 'dependent'] });
    PostgresDatabaseSchemaNode.assert(schema);
    const policy = schema.namespaces['public']?.tables['dependent']?.policies[0];

    const tableRefs = (policy?.dependsOn ?? []).filter((ref) => ref.length === 3);
    expect(tableRefs.map((ref) => ref.map((step) => step.id))).toEqual([
      ['database', 'public', 'dependent'],
      ['database', 'public', 'dependee'],
    ]);
  });

  it('refuses to drop a table that a policy on a table it does not manage uses', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema enums');
    await driver.query('create table enums.dependent (id int4 primary key)');
    await driver.query(
      'create policy dependent_read on enums.dependent using (exists (select 1 from public.dependee))',
    );

    const { result } = await planFor({ public: ['kept'], enums: [] });

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts.map(({ kind, location }) => ({ kind, location }))).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        location: {
          namespaceId: 'enums',
          entityKind: 'table',
          entityName: 'dependent',
          rlsPolicy: 'dependent_read',
        },
      },
    ]);
  });

  it('refuses to drop a table that a policy on another dropped table uses, until that policy is dropped by hand', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create table public.dependent (id int4 primary key)');
    await driver.query(
      'create policy dependent_read on public.dependent using (exists (select 1 from public.dependee))',
    );

    const { result } = await planFor({ public: ['kept'] });

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts.map(({ location }) => location?.rlsPolicy)).toEqual(['dependent_read']);

    await driver.query('drop policy dependent_read on public.dependent');
    expect(await applyAndListTables()).toEqual(['kept']);
  });

  it('refuses to drop two tables whose policies use each other, naming both policies', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create table public.dependent (id int4 primary key)');
    await driver.query(
      'create policy dependent_read on public.dependent using (exists (select 1 from public.dependee))',
    );
    await driver.query(
      'create policy dependee_read on public.dependee using (exists (select 1 from public.dependent))',
    );

    const { result } = await planFor({ public: ['kept'] });

    expect(result.kind).toBe('failure');
    if (result.kind !== 'failure') return;
    expect(result.conflicts.map(({ location }) => location?.rlsPolicy).sort()).toEqual([
      'dependee_read',
      'dependent_read',
    ]);

    await driver.query('drop policy dependent_read on public.dependent');
    await driver.query('drop policy dependee_read on public.dependee');
    expect(await applyAndListTables()).toEqual(['kept']);
  });
});
