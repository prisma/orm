import type { Contract } from '@internal/contract/types';
import {
  databasePoliciesOf,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import type { SqlStorage } from '@internal/sql-contract/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  releaseCandidatePrismaTables,
  releaseCandidateRows,
} from './fixtures/release-candidate-prisma-tables';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  testTimeout,
} from './fixtures/runner-fixtures';

const contractSpace = postgresTargetDescriptor.contractSpace!;
const headHash = contractSpace.headRef.hash;
const [firstMigration] = contractSpace.migrations;

const migrateOnly = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-with-consent',
  },
};

describe("applying the Postgres target's _prisma contract space", { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
    await driver.query('create role prisma_rc_owner');
    await driver.query('create role prisma_migrator');
  }, testTimeout);

  afterAll(async () => {
    await driver.close();
    await database.close();
  }, testTimeout);

  beforeEach(async () => {
    await driver.query('drop schema if exists prisma_contract cascade');
    await driver.query('drop schema if exists prisma cascade');
  }, testTimeout);

  function apply() {
    return applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace,
      driver,
      familyInstance,
      migrations: postgresTargetDescriptor.migrations,
      frameworkComponents,
    });
  }

  async function schemas(): Promise<readonly string[]> {
    const result = await driver.query<{ name: string }>(
      `select nspname as name from pg_namespace where nspname in ('prisma', 'prisma_contract') order by 1`,
    );
    return result.rows.map((row) => row.name);
  }

  async function tablesIn(schema: string): Promise<readonly string[]> {
    const result = await driver.query<{ name: string }>(
      'select table_name as name from information_schema.tables where table_schema = $1 order by 1',
      [schema],
    );
    return result.rows.map((row) => row.name);
  }

  async function signatures() {
    const result = await driver.query<{ space: string; core_hash: string; invariants: string }>(
      'select space, core_hash, invariants::text as invariants from prisma.signatures order by space',
    );
    return result.rows;
  }

  async function recordedPolicies(): Promise<readonly unknown[]> {
    const result = await driver.query<{ policies: unknown }>('select policies from prisma.config');
    return result.rows.map((row) => row.policies);
  }

  async function ledger() {
    const result = await driver.query<{ space: string; migration_name: string }>(
      'select space, migration_name from prisma.ledger order by id',
    );
    return result.rows;
  }

  async function createReleaseCandidateTables(): Promise<void> {
    for (const statement of [...releaseCandidatePrismaTables, ...releaseCandidateRows]) {
      await driver.query(statement);
    }
  }

  it('creates schema prisma with its tables and its own rows on a fresh database', {
    timeout: testTimeout,
  }, async () => {
    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    expect({
      schemas: await schemas(),
      tables: await tablesIn('prisma'),
      signatures: await signatures(),
      ledger: await ledger(),
    }).toEqual({
      schemas: ['prisma'],
      tables: ['config', 'contract', 'ledger', 'signatures'],
      signatures: [{ space: '_prisma', core_hash: headHash, invariants: '{}' }],
      ledger: [{ space: '_prisma', migration_name: firstMigration?.dirName }],
    });
  });

  it('renames the schema of a release candidate and keeps its rows', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    expect({
      schemas: await schemas(),
      tables: await tablesIn('prisma'),
      signatures: await signatures(),
      ledger: await ledger(),
    }).toEqual({
      schemas: ['prisma'],
      tables: ['config', 'contract', 'ledger', 'signatures'],
      signatures: [
        { space: '_prisma', core_hash: headHash, invariants: '{}' },
        { space: 'app', core_hash: 'app-hash', invariants: '{app:invariant}' },
      ],
      ledger: [
        { space: 'app', migration_name: '20261001T0000_init' },
        { space: '_prisma', migration_name: firstMigration?.dirName },
      ],
    });
  });

  it("moves a release candidate's rows into signatures and its application's policies into config, and drops the marker", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query(
      `update prisma_contract.marker set meta = $1::jsonb, updated_at = '2026-10-01T00:00:00Z' where space = 'app'`,
      [JSON.stringify({ policies: migrateOnly, kept: 'elsewhere' })],
    );
    await driver.query(
      `insert into prisma_contract.marker (space, core_hash, profile_hash, invariants, meta, updated_at)
       values ('pgvector', 'ext-hash', 'ext-profile', '{ext:invariant}', '{"policies": {"change": ["reconcile"]}}', '2026-10-02T00:00:00Z')`,
    );

    const result = await apply();

    const signed = await driver.query<{ space: string; profile_hash: string; signed_at: string }>(
      `select space, profile_hash, to_char(signed_at at time zone 'UTC', 'YYYY-MM-DD') as signed_at
       from prisma.signatures where space <> '_prisma' order by space`,
    );
    expect(result.ok && result.value.outcome).toBe('applied');
    expect({
      tables: await tablesIn('prisma'),
      signatures: await signatures(),
      signed: signed.rows,
      policies: await recordedPolicies(),
    }).toEqual({
      tables: ['config', 'contract', 'ledger', 'signatures'],
      signatures: [
        { space: '_prisma', core_hash: headHash, invariants: '{}' },
        { space: 'app', core_hash: 'app-hash', invariants: '{app:invariant}' },
        { space: 'pgvector', core_hash: 'ext-hash', invariants: '{ext:invariant}' },
      ],
      signed: [
        { space: 'app', profile_hash: 'app-profile', signed_at: '2026-10-01' },
        { space: 'pgvector', profile_hash: 'ext-profile', signed_at: '2026-10-02' },
      ],
      policies: [migrateOnly],
    });
  });

  it("records no policies when the release candidate's application row records none", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();

    await apply();

    expect({ tables: await tablesIn('prisma'), policies: await recordedPolicies() }).toEqual({
      tables: ['config', 'contract', 'ledger', 'signatures'],
      policies: [],
    });
  });

  it('moves policies a release candidate stored as JSON null as they are, so they are still reported as unreadable', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query(
      `update prisma_contract.marker set meta = '{"policies": null}' where space = 'app'`,
    );

    await apply();

    const config = await controlAdapter.readDatabaseConfig(driver);
    expect({
      policies: await recordedPolicies(),
      config,
      readable: databasePoliciesOf(config).ok,
    }).toEqual({ policies: [null], config: { policies: null }, readable: false });
  });

  it("changes nothing on a second call after moving a release candidate's rows", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query(`update prisma_contract.marker set meta = $1::jsonb where space = 'app'`, [
      JSON.stringify({ policies: migrateOnly }),
    ]);
    await apply();
    const before = {
      signatures: await signatures(),
      ledger: await ledger(),
      policies: await recordedPolicies(),
    };

    const result = await apply();

    expect(result.ok && result.value).toEqual({ outcome: 'atHead', operationsExecuted: 0 });
    expect({
      signatures: await signatures(),
      ledger: await ledger(),
      policies: await recordedPolicies(),
    }).toEqual(before);
  });

  it('stops, names the table and changes nothing when a table lacks an expected column', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('alter table prisma_contract.marker drop column invariants');

    const result = await apply();

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect({
      code: result.failure.code,
      message: result.failure.message,
      databaseUnchanged: result.failure.meta.databaseUnchanged,
    }).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: expect.stringContaining(
        'Table "prisma_contract"."marker", which the release candidates of Prisma 8 created, must have column "invariants" of type text[], NOT NULL.',
      ),
      databaseUnchanged: true,
    });
    const rows = await driver.query<{ space: string }>(
      'select space from prisma_contract.marker order by space',
    );
    expect({ schemas: await schemas(), markers: rows.rows }).toEqual({
      schemas: ['prisma_contract'],
      markers: [{ space: 'app' }],
    });
  });

  it("stops, names them and changes nothing when other objects depend on the release candidate's marker table", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query(
      'create view public.marker_report as select space, core_hash from prisma_contract.marker',
    );
    await driver.query(
      'create function public.latest_marker() returns prisma_contract.marker language sql as $$ select * from prisma_contract.marker limit 1 $$',
    );
    await driver.query(
      'create function public.count_markers(markers prisma_contract.marker[]) returns int language sql as $$ select cardinality(markers) $$',
    );

    try {
      const result = await apply();

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect({
        code: result.failure.code,
        summary: result.failure.message,
        why: result.failure.why,
        dependents: result.failure.meta.blockingObjects,
        schemas: await schemas(),
        markers: (await driver.query('select space from prisma_contract.marker')).rows,
      }).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        summary:
          'Table "prisma_contract"."marker" cannot be dropped while function public.count_markers(prisma_contract.marker[]), function public.latest_marker() and view public.marker_report depend on it.',
        why: expect.stringContaining(
          'then create them again over "prisma"."signatures" once the command has run.',
        ),
        dependents: [
          { kind: 'function', name: 'public.count_markers(prisma_contract.marker[])' },
          { kind: 'function', name: 'public.latest_marker()' },
          { kind: 'view', name: 'public.marker_report' },
        ],
        schemas: ['prisma_contract'],
        markers: [{ space: 'app' }],
      });
    } finally {
      await driver.query('drop view public.marker_report');
      await driver.query('drop function public.latest_marker()');
      await driver.query('drop function public.count_markers(prisma_contract.marker[])');
    }
  });

  it("stops before anything changes when the only dependent takes an array of the release candidate's marker rows", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query(
      'create function public.count_markers(markers prisma_contract.marker[]) returns int language sql as $$ select cardinality(markers) $$',
    );

    try {
      const result = await apply();

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect({
        code: result.failure.code,
        dependents: result.failure.meta.blockingObjects,
        databaseUnchanged: result.failure.meta.databaseUnchanged,
        schemas: await schemas(),
      }).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        dependents: [{ kind: 'function', name: 'public.count_markers(prisma_contract.marker[])' }],
        databaseUnchanged: true,
        schemas: ['prisma_contract'],
      });
    } finally {
      await driver.query('drop function public.count_markers(prisma_contract.marker[])');
    }
  });

  it("stops, naming the table, when the old schema exists and prisma holds a table of the project's own", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('create schema prisma');
    await driver.query('create table prisma.kept (id int)');

    expect(await failureMessage()).toBe(
      'Schema "prisma" holds table prisma.kept, which Prisma did not create.',
    );
    expect({ schemas: await schemas(), tables: await tablesIn('prisma') }).toEqual({
      schemas: ['prisma', 'prisma_contract'],
      tables: ['kept'],
    });
  });

  it('drops an empty prisma beside the schema of a release candidate, then renames', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('create schema prisma');

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    expect({ schemas: await schemas(), signatures: await signatures() }).toEqual({
      schemas: ['prisma'],
      signatures: [
        { space: '_prisma', core_hash: headHash, invariants: '{}' },
        { space: 'app', core_hash: 'app-hash', invariants: '{app:invariant}' },
      ],
    });
  });

  it('stops, naming it, and changes nothing, when prisma holds only a function', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('create schema prisma');
    await driver.query("create function prisma.kept() returns int language sql as 'select 1'");

    expect(await failureMessage()).toBe(
      'Schema "prisma" holds function prisma.kept(), which Prisma did not create.',
    );
    const functions = await driver.query<{ name: string }>(
      "select proname as name from pg_proc where pronamespace = 'prisma'::regnamespace",
    );
    expect({ schemas: await schemas(), functions: functions.rows }).toEqual({
      schemas: ['prisma', 'prisma_contract'],
      functions: [{ name: 'kept' }],
    });
  });

  async function giveReleaseCandidateTablesTo(role: string): Promise<void> {
    await driver.query(`alter schema prisma_contract owner to ${role}`);
    for (const table of ['marker', 'ledger', 'contract']) {
      await driver.query(`alter table prisma_contract.${table} owner to ${role}`);
    }
  }

  async function failureMessageAs(role: string): Promise<string> {
    await driver.query(`set role ${role}`);
    try {
      return await failureMessage();
    } finally {
      await driver.query('reset role');
    }
  }

  it('stops, saying what it needs, when an empty prisma beside the schema of a release candidate is owned by another role', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    await driver.query('create schema prisma authorization prisma_rc_owner');

    const message = await failureMessageAs('prisma_migrator');

    expect(message).toContain(
      'The role that runs this command must have the privileges of the role that owns schema "prisma"',
    );
    expect(message).toContain('ALTER SCHEMA "prisma" OWNER TO <migrating role>');
    expect(await schemas()).toEqual(['prisma', 'prisma_contract']);
  });

  /** When the development server has streams enabled it records DDL in `_prisma_dev_wal`, so a non-superuser role needs access to it. */
  async function allowDevelopmentServerLog(verb: 'grant' | 'revoke', preposition: 'to' | 'from') {
    const { rows } = await driver.query<{ exists: boolean }>(
      "select exists(select 1 from pg_namespace where nspname = '_prisma_dev_wal') as exists",
    );
    if (!rows[0]?.exists) return;
    await driver.query(`${verb} usage on schema _prisma_dev_wal ${preposition} prisma_migrator`);
    await driver.query(
      `${verb} all on all tables in schema _prisma_dev_wal ${preposition} prisma_migrator`,
    );
    await driver.query(
      `${verb} all on all sequences in schema _prisma_dev_wal ${preposition} prisma_migrator`,
    );
  }

  it('drops an empty prisma the role owns beside the schema of a release candidate, then renames, when the role owns the old schema and its tables', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    await driver.query('create schema prisma authorization prisma_migrator');
    const { rows } = await driver.query<{ name: string }>('select current_database() as name');
    const database = `"${rows[0]?.name}"`;
    await driver.query(`grant create on database ${database} to prisma_migrator`);
    await allowDevelopmentServerLog('grant', 'to');

    await driver.query('set role prisma_migrator');
    let result: Awaited<ReturnType<typeof apply>>;
    try {
      result = await apply();
    } finally {
      await driver.query('reset role');
      await driver.query(`revoke create on database ${database} from prisma_migrator`);
      await allowDevelopmentServerLog('revoke', 'from');
    }

    expect(result.ok ? result.value.outcome : result.failure).toBe('applied');
    expect({ schemas: await schemas(), tables: await tablesIn('prisma') }).toEqual({
      schemas: ['prisma'],
      tables: ['config', 'contract', 'ledger', 'signatures'],
    });
  });

  async function applyAsMigratorWithoutCreateOnDatabase(): Promise<
    Awaited<ReturnType<typeof apply>>
  > {
    await allowDevelopmentServerLog('grant', 'to');
    await driver.query('set role prisma_migrator');
    try {
      return await apply();
    } finally {
      await driver.query('reset role');
      await allowDevelopmentServerLog('revoke', 'from');
    }
  }

  it('stops, saying how to give the role schema prisma, when the role may not create schemas in the database', {
    timeout: testTimeout,
  }, async () => {
    const result = await applyAsMigratorWithoutCreateOnDatabase();

    expect(
      result.ok ? result.value : { code: result.failure.code, why: result.failure.why },
    ).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: expect.stringContaining(
        'Creating schema "prisma" needs the CREATE privilege on the database, which the role that runs this command does not have. Have a role that has it and is a member of the role that runs this command, such as the owner of the database after GRANT <migrating role> TO <owner>, create the schema for that role with CREATE SCHEMA "prisma" AUTHORIZATION <migrating role>, or grant the privilege with GRANT CREATE ON DATABASE <database> TO <migrating role>, then run the command again.',
      ),
    });
    expect(await schemas()).toEqual([]);
  });

  it('sets up its tables in a schema prisma created for a role that may not create schemas in the database', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma authorization prisma_migrator');

    const result = await applyAsMigratorWithoutCreateOnDatabase();

    expect(result.ok ? result.value.outcome : result.failure).toBe('applied');
    expect(await tablesIn('prisma')).toEqual(['config', 'contract', 'ledger', 'signatures']);
  });

  it("stops, saying what it needs, when the role owns the release candidate's schema but not a table in it", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    await driver.query('alter table prisma_contract.ledger owner to prisma_rc_owner');

    const message = await failureMessageAs('prisma_migrator');

    expect(message).toContain(
      'The role that runs this command must have the privileges of the role that owns table "prisma_contract"."ledger"',
    );
    expect(message).toContain('ALTER TABLE "prisma_contract"."ledger" OWNER TO <migrating role>');
    expect(await schemas()).toEqual(['prisma_contract']);
  });

  /** Applies as `prisma_migrator`, with what a role that is not a superuser needs to change the schema here. */
  async function applyAsMigrator(): Promise<Awaited<ReturnType<typeof apply>>> {
    const { rows } = await driver.query<{ name: string }>('select current_database() as name');
    const database = `"${rows[0]?.name}"`;
    await driver.query(`grant create on database ${database} to prisma_migrator`);
    await allowDevelopmentServerLog('grant', 'to');
    await driver.query('set role prisma_migrator');
    try {
      return await apply();
    } finally {
      await driver.query('reset role');
      await driver.query(`revoke create on database ${database} from prisma_migrator`);
      await allowDevelopmentServerLog('revoke', 'from');
    }
  }

  async function appSignatures() {
    return (await signatures()).filter((row) => row.space !== '_prisma');
  }

  it("stops before anything changes when row-level security is forced on the release candidate's marker table", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    await driver.query('alter table prisma_contract.marker enable row level security');
    await driver.query('alter table prisma_contract.marker force row level security');

    const result = await applyAsMigrator();

    const keptRows = (await schemas()).includes('prisma_contract')
      ? 'select space from prisma_contract.marker'
      : "select space from prisma.signatures where space <> '_prisma'";
    expect({
      code: result.ok ? result.value.outcome : result.failure.code,
      message: result.ok ? undefined : result.failure.message,
      schemas: await schemas(),
      markers: (await driver.query(keptRows)).rows,
    }).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: expect.stringContaining(
        'Row-level security must not hide any row of table "prisma_contract"."marker" from the role that runs this command, because this migration copies its rows into "prisma"."signatures" and "prisma"."config" and then drops it, so a row it cannot read would be lost. The role owns the table, as the checks before this one require, so it can turn off forced row-level security on it with ALTER TABLE "prisma_contract"."marker" NO FORCE ROW LEVEL SECURITY. Or run the command once as a role that bypasses row-level security and also owns the schema and its tables.',
      ),
      schemas: ['prisma_contract'],
      markers: [{ space: 'app' }],
    });
  });

  it("moves the release candidate's rows when its owner runs the command and row-level security is enabled on the marker table but not forced", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    await driver.query('alter table prisma_contract.marker enable row level security');

    const result = await applyAsMigrator();

    expect({
      outcome: result.ok ? result.value.outcome : result.failure,
      schemas: await schemas(),
      signatures: await appSignatures(),
    }).toEqual({
      outcome: 'applied',
      schemas: ['prisma'],
      signatures: [{ space: 'app', core_hash: 'app-hash', invariants: '{app:invariant}' }],
    });
  });

  it("moves the release candidate's rows when row-level security is forced and a role that bypasses it and owns the tables runs the command", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    await driver.query('alter table prisma_contract.marker enable row level security');
    await driver.query('alter table prisma_contract.marker force row level security');

    await driver.query('alter role prisma_migrator bypassrls');
    let result: Awaited<ReturnType<typeof apply>>;
    try {
      result = await applyAsMigrator();
    } finally {
      await driver.query('alter role prisma_migrator nobypassrls');
    }

    expect({
      outcome: result.ok ? result.value.outcome : result.failure,
      schemas: await schemas(),
      signatures: await appSignatures(),
    }).toEqual({
      outcome: 'applied',
      schemas: ['prisma'],
      signatures: [{ space: 'app', core_hash: 'app-hash', invariants: '{app:invariant}' }],
    });
  });

  it('stops before moving, saying what a non-owner can do, when row-level security hides rows of a marker table already in prisma', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('alter schema prisma_contract rename to prisma');
    await driver.query('alter schema prisma owner to prisma_migrator');
    await driver.query('alter table prisma.marker enable row level security');
    await driver.query('grant select on prisma.marker to prisma_migrator');

    const result = await applyAsMigrator();

    expect({
      code: result.ok ? result.value.outcome : result.failure.code,
      message: result.ok ? undefined : result.failure.message,
      markers: (await driver.query('select space from prisma.marker')).rows,
    }).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: expect.stringContaining(
        'Row-level security must not hide any row of table "prisma"."marker" from the role that runs this command, because this migration copies its rows into "prisma"."signatures" and "prisma"."config" and then drops it, so a row it cannot read would be lost. A role that owns the table can turn off forced row-level security on it with ALTER TABLE "prisma"."marker" NO FORCE ROW LEVEL SECURITY, then run the command. A role that does not own the table can do neither that nor the drop, so run the command as the table\'s owner, or as a role that bypasses row-level security and also owns the table.',
      ),
      markers: [{ space: 'app' }],
    });
  });

  function executeOf(operationId: string): readonly string[] {
    const operation = firstMigration?.ops.find((op) => op.id === operationId) as
      | { readonly execute: readonly { readonly sql: string }[] }
      | undefined;
    return (operation?.execute ?? []).map((step) => step.sql);
  }

  it('stops while moving, and keeps every row of marker, when its owner forces row-level security after the check before the move', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    await driver.query('alter schema prisma_contract rename to prisma');
    for (const sql of [
      ...executeOf('_prisma.create-table.signatures'),
      ...executeOf('_prisma.create-table.config'),
    ]) {
      await driver.query(sql);
    }
    await driver.query('alter table prisma.signatures owner to prisma_migrator');
    await driver.query('alter table prisma.config owner to prisma_migrator');
    await driver.query('alter table prisma.marker enable row level security');
    await driver.query('alter table prisma.marker force row level security');

    await allowDevelopmentServerLog('grant', 'to');
    await driver.query('begin');
    await driver.query('set local role prisma_migrator');
    let failure: unknown;
    try {
      for (const sql of executeOf('_prisma.move-marker')) {
        await driver.query(sql);
      }
    } catch (error) {
      failure = error;
    } finally {
      await driver.query('rollback');
      await allowDevelopmentServerLog('revoke', 'from');
    }

    expect({
      failure: failure instanceof Error ? failure.message : failure,
      markers: (await driver.query('select space from prisma.marker')).rows,
    }).toEqual({
      failure: expect.stringContaining(
        'Row-level security must not hide any row of table "prisma"."marker" from the role that runs this command',
      ),
      markers: [{ space: 'app' }],
    });
  });

  it('touches nothing on a second call', { timeout: testTimeout }, async () => {
    await apply();
    const ledgerBefore = await ledger();

    const result = await apply();

    expect(result.ok && result.value).toEqual({ outcome: 'atHead', operationsExecuted: 0 });
    expect(await ledger()).toEqual(ledgerBefore);
  });

  async function failureMessage(): Promise<string> {
    const result = await apply();
    if (result.ok) throw new Error(`expected a failure, got ${JSON.stringify(result.value)}`);
    expect(result.failure.code).toBe('MIGRATION.PRECHECK_FAILED');
    return result.failure.message;
  }

  it("creates tables the space's contract describes exactly", {
    timeout: testTimeout,
  }, async () => {
    await apply();

    const contract = familyInstance.deserializeContract(
      contractSpace.contractJson,
    ) as Contract<SqlStorage>;
    const schema = await familyInstance.introspect({ driver, contract });
    const verified = familyInstance.verifySchema({
      contract,
      schema,
      strict: true,
      frameworkComponents,
    });
    expect(verified.ok ? [] : verified.schema.issues).toEqual([]);
  });

  it('adds the missing tables to a database a release candidate only signed', {
    timeout: testTimeout,
  }, async () => {
    const [createSchema, createMarker] = releaseCandidatePrismaTables;
    const [insertMarker] = releaseCandidateRows;
    for (const statement of [createSchema, createMarker, insertMarker]) {
      await driver.query(statement!);
    }

    const result = await apply();

    expect(result.ok && result.value.outcome).toBe('applied');
    expect({ tables: await tablesIn('prisma'), signatures: await signatures() }).toEqual({
      tables: ['config', 'contract', 'ledger', 'signatures'],
      signatures: [
        { space: '_prisma', core_hash: headHash, invariants: '{}' },
        { space: 'app', core_hash: 'app-hash', invariants: '{app:invariant}' },
      ],
    });
  });

  it('keeps the stored contracts of a release candidate', { timeout: testTimeout }, async () => {
    await createReleaseCandidateTables();
    await driver.query(
      `insert into prisma_contract.contract (core_hash, contract_json) values ('app-hash', '{"kept": true}'::jsonb)`,
    );

    await apply();

    const stored = await driver.query<{ core_hash: string; contract_json: unknown }>(
      'select core_hash, contract_json from prisma.contract',
    );
    expect(stored.rows).toEqual([{ core_hash: 'app-hash', contract_json: { kept: true } }]);
  });

  it('stops on a column of another type', { timeout: testTimeout }, async () => {
    await createReleaseCandidateTables();
    await driver.query(
      'alter table prisma_contract.ledger alter column migration_name type varchar(200)',
    );

    expect(await failureMessage()).toContain(
      'Table "prisma_contract"."ledger", which the release candidates of Prisma 8 created, must have column "migration_name" of type text, NOT NULL.',
    );
    expect(await schemas()).toEqual(['prisma_contract']);
  });

  it('stops on a column of another nullability', { timeout: testTimeout }, async () => {
    for (const statement of releaseCandidatePrismaTables) await driver.query(statement);
    await driver.query('alter table prisma_contract.marker alter column app_tag set not null');

    expect(await failureMessage()).toContain('must have column "app_tag" of type text, nullable.');
    expect(await schemas()).toEqual(['prisma_contract']);
  });

  it('names the table in the schema prisma, and no release, when a table there has another form', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma');
    await driver.query('create table prisma.ledger (id int)');

    const result = await apply();

    expect(result.ok ? result.value : result.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: 'Schema "prisma" holds table prisma.ledger, which Prisma did not create.',
    });
    expect(result.ok ? undefined : result.failure.why).not.toContain('release candidates');
  });

  it('stops, naming the table, when prisma holds a marker table Prisma did not create', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma');
    await driver.query('create table prisma.marker (space text primary key, note text)');

    expect(await failureMessage()).toBe(
      'Schema "prisma" holds table prisma.marker, which Prisma did not create.',
    );
    expect(await tablesIn('prisma')).toEqual(['marker']);
  });

  it("stops, names its objects and changes nothing when prisma is a schema of the project's own", {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma');
    await driver.query('create table prisma.users (id serial primary key, email text)');
    await driver.query('create view prisma.emails as select email from prisma.users');

    const result = await apply();

    expect(result.ok ? result.value : result.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Schema "prisma" holds table prisma.users and view prisma.emails, which Prisma did not create.',
      why: expect.stringContaining(
        'Rename it with ALTER SCHEMA "prisma" RENAME TO <other schema>, change the contract and every other place that names it to the new name, then run the command again.',
      ),
      meta: {
        databaseUnchanged: true,
        blockingObjects: [
          { kind: 'table', name: 'prisma.users' },
          { kind: 'view', name: 'prisma.emails' },
        ],
      },
    });
    expect({ schemas: await schemas(), tables: await tablesIn('prisma') }).toEqual({
      schemas: ['prisma'],
      tables: ['emails', 'users'],
    });
  });

  it("stops on a table of the project's own that has the name of one of Prisma's tables", {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma');
    await driver.query(
      'create table prisma.config (id boolean primary key, policies jsonb not null, theme text)',
    );

    expect(await failureMessage()).toBe(
      'Schema "prisma" holds table prisma.config, which Prisma did not create.',
    );
    expect(await tablesIn('prisma')).toEqual(['config']);
  });

  it("stops, naming both, when prisma holds a table signatures without the columns Prisma reads beside a table of the project's own", {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma');
    await driver.query(
      'create table prisma.signatures (space text, core_hash text, profile_hash text)',
    );
    await driver.query('create table prisma.users (id int)');

    expect(await failureMessage()).toBe(
      'Schema "prisma" holds table prisma.signatures and table prisma.users, which Prisma did not create.',
    );
    expect(await tablesIn('prisma')).toEqual(['signatures', 'users']);
  });

  it("names a sequence and a type of the project's own in prisma", {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma');
    await driver.query('create sequence prisma.counter');
    await driver.query("create type prisma.mood as enum ('calm')");

    expect(await failureMessage()).toBe(
      'Schema "prisma" holds sequence prisma.counter and type prisma.mood, which Prisma did not create.',
    );
  });

  it('runs again on the tables of a later release of Prisma 8, which has added a column and a table', {
    timeout: testTimeout,
  }, async () => {
    await apply();
    await driver.query('alter table prisma.ledger add column applied_by text');
    await driver.query('alter table prisma.signatures add column signed_by text');
    await driver.query('create table prisma.later (id bigserial primary key)');
    await driver.query("delete from prisma.signatures where space = '_prisma'");

    const result = await apply();

    expect(result.ok ? result.value.outcome : result.failure).toBe('applied');
    expect(await tablesIn('prisma')).toEqual([
      'config',
      'contract',
      'later',
      'ledger',
      'signatures',
    ]);
  });

  it("stops, naming them and not the release candidate's ledger the project added a column to, when the release candidate's schema holds objects of the project's own", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('alter table prisma_contract.ledger add column applied_by text');
    await driver.query(
      'create view prisma_contract.migrations_by_space as select space, count(*) from prisma_contract.ledger group by space',
    );
    await driver.query('create table prisma_contract.notes (id int)');

    const result = await apply();

    expect(result.ok ? result.value : result.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Schema "prisma_contract" holds table prisma_contract.notes and view prisma_contract.migrations_by_space, which Prisma did not create.',
      meta: {
        databaseUnchanged: true,
        failedCheck: { operationId: '_prisma.rename-release-candidate-schema' },
      },
    });
    expect({
      schemas: await schemas(),
      tables: await tablesIn('prisma_contract'),
    }).toEqual({
      schemas: ['prisma_contract'],
      tables: ['contract', 'ledger', 'marker', 'migrations_by_space', 'notes'],
    });
  });

  it('renames the schema of a release candidate and keeps its ledger when the project added a column and an index to it', {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('alter table prisma_contract.ledger add column applied_by text');
    await driver.query('create index ledger_applied_by_idx on prisma_contract.ledger (applied_by)');

    const result = await apply();

    expect(result.ok ? result.value.outcome : result.failure).toBe('applied');
    const added = await driver.query<{ name: string }>(
      "select column_name as name from information_schema.columns where table_schema = 'prisma' and table_name = 'ledger' and column_name = 'applied_by'",
    );
    expect({ schemas: await schemas(), ledger: await ledger(), added: added.rows }).toEqual({
      schemas: ['prisma'],
      ledger: [
        { space: 'app', migration_name: '20261001T0000_init' },
        { space: '_prisma', migration_name: firstMigration?.dirName },
      ],
      added: [{ name: 'applied_by' }],
    });
  });

  it("stops, naming the column, and changes nothing when the project added a column holding data to the release candidate's marker, which Prisma drops once its rows are moved", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('alter table prisma_contract.marker add column note text');
    await driver.query("update prisma_contract.marker set note = 'kept by the project'");

    const result = await apply();

    expect(result.ok ? result.value : result.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Table "prisma_contract"."marker" has column note, which Prisma did not create and does not keep.',
      why: expect.stringContaining(
        'ALTER TABLE "prisma_contract"."marker" DROP COLUMN <column>, then run the command again. This command found such columns there.',
      ),
      meta: {
        databaseUnchanged: true,
        failedCheck: { operationId: '_prisma.rename-release-candidate-schema' },
        blockingObjects: [{ kind: 'table column', name: 'prisma_contract.marker.note' }],
      },
    });
    const notes = await driver.query<{ note: string }>('select note from prisma_contract.marker');
    expect({
      schemas: await schemas(),
      tables: await tablesIn('prisma_contract'),
      notes: notes.rows,
    }).toEqual({
      schemas: ['prisma_contract'],
      tables: ['contract', 'ledger', 'marker'],
      notes: [{ note: 'kept by the project' }],
    });
  });

  it('names a table in prisma that the role that runs the command may not see', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma authorization prisma_rc_owner');
    await driver.query('create table prisma.secrets (id int)');

    expect(await failureMessageAs('prisma_migrator')).toBe(
      'Schema "prisma" holds table prisma.secrets, which Prisma did not create.',
    );
  });

  it('keeps its tables in an empty prisma the role owns', { timeout: testTimeout }, async () => {
    await driver.query('create schema prisma authorization prisma_migrator');

    const result = await applyAsMigrator();

    expect(result.ok ? result.value.outcome : result.failure).toBe('applied');
    expect(await tablesIn('prisma')).toEqual(['config', 'contract', 'ledger', 'signatures']);
  });

  it('keeps its tables in an empty prisma another role owns, when the role may use it and create in it but may not create in the database', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma authorization prisma_rc_owner');
    await driver.query('grant usage, create on schema prisma to prisma_migrator');
    const { rows } = await driver.query<{ name: string }>('select current_database() as name');
    const database = `"${rows[0]?.name}"`;
    await driver.query(`revoke create on database ${database} from public`);
    await allowDevelopmentServerLog('grant', 'to');

    await driver.query('set role prisma_migrator');
    let mayCreateInDatabase: boolean | undefined;
    let result: Awaited<ReturnType<typeof apply>>;
    try {
      const privilege = await driver.query<{ may: boolean }>(
        "select has_database_privilege(current_database(), 'CREATE') as may",
      );
      mayCreateInDatabase = privilege.rows[0]?.may;
      result = await apply();
    } finally {
      await driver.query('reset role');
      await driver.query(`grant create on database ${database} to public`);
      await allowDevelopmentServerLog('revoke', 'from');
    }

    expect({
      mayCreateInDatabase,
      outcome: result.ok ? result.value.outcome : result.failure,
    }).toEqual({ mayCreateInDatabase: false, outcome: 'applied' });
    const owners = await driver.query<{ name: string; owner: string }>(
      "select relname as name, relowner::regrole::text as owner from pg_class where relnamespace = 'prisma'::regnamespace and relkind = 'r' order by 1",
    );
    expect(owners.rows).toEqual(
      ['config', 'contract', 'ledger', 'signatures'].map((name) => ({
        name,
        owner: 'prisma_migrator',
      })),
    );
  });

  it('stops, saying what it needs, when the role may not create in an empty prisma', {
    timeout: testTimeout,
  }, async () => {
    await driver.query('create schema prisma authorization prisma_rc_owner');

    const message = await failureMessageAs('prisma_migrator');

    expect(message).toContain(
      'The role that runs this command must have the USAGE and CREATE privileges on schema "prisma" while the schema is empty',
    );
    expect(message).toContain('GRANT USAGE, CREATE ON SCHEMA "prisma" TO <migrating role>');
    expect(message).not.toContain('OWNER TO');
    expect({ schemas: await schemas(), tables: await tablesIn('prisma') }).toEqual({
      schemas: ['prisma'],
      tables: [],
    });
  });

  it('runs its operations again on a database that already holds its tables', {
    timeout: testTimeout,
  }, async () => {
    await apply();
    await driver.query("delete from prisma.signatures where space = '_prisma'");

    const result = await apply();

    expect(result.ok ? result.value.outcome : result.failure).toBe('applied');
    expect(await tablesIn('prisma')).toEqual(['config', 'contract', 'ledger', 'signatures']);
  });

  it("stops, saying what it needs, when the role does not own the release candidate's schema", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await driver.query('alter schema prisma_contract owner to prisma_rc_owner');
    await driver.query('grant usage on schema prisma_contract to prisma_migrator');

    await driver.query('set role prisma_migrator');
    let message: string;
    try {
      message = await failureMessage();
    } finally {
      await driver.query('reset role');
    }

    expect(message).toContain(
      'The role that runs this command must have the privileges of the role that owns schema "prisma_contract"',
    );
    expect(message).toContain('ALTER SCHEMA "prisma_contract" OWNER TO <migrating role>');
    expect(message).toContain('ALTER TABLE "prisma_contract"."contract" OWNER TO <migrating role>');
    expect(message).not.toContain('CREATE privilege');
    expect(await schemas()).toEqual(['prisma_contract']);
  });

  it("stops, saying what it needs, when the role owns the release candidate's schema but may not create in the database", {
    timeout: testTimeout,
  }, async () => {
    await createReleaseCandidateTables();
    await giveReleaseCandidateTablesTo('prisma_migrator');
    const { rows } = await driver.query<{ name: string }>('select current_database() as name');
    const database = `"${rows[0]?.name}"`;
    await driver.query(`revoke create on database ${database} from public`);

    await driver.query('set role prisma_migrator');
    let message: string;
    try {
      message = await failureMessage();
    } finally {
      await driver.query('reset role');
      await driver.query(`grant create on database ${database} to public`);
    }

    expect(message).toContain(
      'The role that runs this command must have the CREATE privilege on the database',
    );
    expect(message).toContain(
      'GRANT CREATE ON DATABASE <database> TO <migrating role>, or run the command once as a role that has it and also owns the schema and its tables.',
    );
    expect(message).not.toContain('privileges of the role that owns');
    expect(await schemas()).toEqual(['prisma_contract']);
  });

  it('applies nothing when a later release brought the space further', {
    timeout: testTimeout,
  }, async () => {
    await apply();
    await driver.query(
      "update prisma.signatures set core_hash = 'later-release' where space = '_prisma'",
    );
    await driver.query(
      `insert into prisma.ledger (space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations)
       values ('_prisma', '20270101T0000_later', 'later-hash', $1, 'later-release', '[]'::jsonb)`,
      [headHash],
    );
    const ledgerBefore = await ledger();

    const result = await apply();

    expect(result.ok && result.value).toEqual({ outcome: 'ahead', operationsExecuted: 0 });
    expect(await ledger()).toEqual(ledgerBefore);
  });
});
