/**
 * Prisma's own tables on PostgreSQL, through the commands.
 *
 * A database a release candidate of Prisma 8 set up keeps Prisma's tables in the schema
 * `prisma_contract`. Every command that changes a database renames it to `prisma`, moves the
 * release candidate's rows of `prisma_contract.marker` into `prisma.signatures` and its policies into `prisma.config`,
 * and writes the `_prisma` space's rows before it reads anything; a command that only reads, and a dry run, say an
 * earlier release wrote the tables and change nothing. The release candidate's tables are built
 * from the statements it ran, copied as text, and its rows as it would have written them after
 * applying one migration, so nothing here depends on today's code for the old form.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRISMA_CONTRACT_SPACE_ID } from '@prisma/orm-framework/components/control';
import postgresTargetDescriptor from '@prisma/orm-target-postgres/target/control';
import { describe, expect, it } from 'vitest';
import { releaseCandidatePrismaTables } from '../../../../packages/3-targets/postgres/2-adapter/test/migrations/fixtures/release-candidate-prisma-tables';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  appMigrationsDir,
  type ContractVariant,
  EMPTY_CONTRACT_HASH,
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationLog,
  runMigrationStatus,
  setupJourney,
  sql,
  swapContract,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const PRISMA_TABLES_HEAD = postgresTargetDescriptor.contractSpace!.headRef.hash;
const FIRST_PRISMA_TABLES_MIGRATION =
  postgresTargetDescriptor.contractSpace!.migrations[0]!.dirName;
const PRISMA_CONTRACT_SPACE_BEHIND = 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND';
const UPGRADE_INSTRUCTIONS =
  'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app';
const BROUGHT_UP_TO_DATE =
  'The records Prisma keeps for itself in this database were brought up to date.';
const EARLIER_HASH_RULES = 'record the hashes an earlier release gave those contracts';
const SIGN_AS_THE_UPGRADE_GUIDE_SAYS = [
  {
    kind: 'user-choice',
    label: expect.stringContaining(
      'under "Deploy and sign every database". https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29',
    ),
  },
  {
    kind: 'user-choice',
    label: expect.stringContaining(
      'under "Sign every database in that release\'s deploy". https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26',
    ),
  },
];
/** A space key in a command's JSON output that names the Prisma contract space. */
const LISTS_PRISMA_CONTRACT_SPACE = /"(space|spaceId|id)":\s*"_prisma"/;

interface WrittenMigration {
  readonly dirName: string;
  readonly from: string | null;
  readonly to: string;
  readonly migrationHash: string;
  readonly ops: readonly {
    readonly execute?: readonly { readonly sql: string; readonly params?: readonly unknown[] }[];
  }[];
}

function readMigration(ctx: JourneyContext, dirName: string): WrittenMigration {
  const dir = join(appMigrationsDir(ctx), dirName);
  const metadata = JSON.parse(readFileSync(join(dir, 'migration.json'), 'utf-8'));
  return {
    dirName,
    from: metadata.from,
    to: metadata.to,
    migrationHash: metadata.migrationHash,
    ops: JSON.parse(readFileSync(join(dir, 'ops.json'), 'utf-8')),
  };
}

function emittedProfileHash(ctx: JourneyContext): string {
  const contract = JSON.parse(readFileSync(join(ctx.outputDir, 'contract.json'), 'utf-8'));
  return contract.profileHash;
}

/**
 * The database a release candidate left after `db migrate` applied `migrations`: its tables, the
 * migrations' statements, and the signature and ledger rows it wrote in `prisma_contract`.
 */
async function buildReleaseCandidateDatabase(
  connectionString: string,
  ctx: JourneyContext,
  migrations: readonly WrittenMigration[],
): Promise<void> {
  for (const statement of releaseCandidatePrismaTables) {
    await sql(connectionString, statement);
  }
  for (const migration of migrations) {
    for (const operation of migration.ops) {
      for (const step of operation.execute ?? []) {
        await sql(connectionString, step.sql, [...(step.params ?? [])]);
      }
    }
    await sql(
      connectionString,
      `INSERT INTO prisma_contract.ledger
         (space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations)
       VALUES ('app', $1, $2, $3, $4, $5::jsonb)`,
      [
        migration.dirName,
        migration.migrationHash,
        migration.from ?? EMPTY_CONTRACT_HASH,
        migration.to,
        JSON.stringify(migration.ops),
      ],
    );
  }
  await sql(
    connectionString,
    `INSERT INTO prisma_contract.marker (space, core_hash, profile_hash) VALUES ('app', $1, $2)`,
    [migrations.at(-1)?.to, emittedProfileHash(ctx)],
  );
}

async function schemas(connectionString: string): Promise<readonly unknown[]> {
  const result = await sql(
    connectionString,
    `SELECT nspname AS name FROM pg_namespace WHERE nspname in ('prisma', 'prisma_contract') ORDER BY 1`,
  );
  return result.rows.map((row) => row['name']);
}

async function signatures(connectionString: string) {
  const result = await sql(
    connectionString,
    'SELECT space, core_hash FROM prisma.signatures ORDER BY space',
  );
  return result.rows;
}

async function publicTables(connectionString: string): Promise<readonly unknown[]> {
  const result = await sql(
    connectionString,
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`,
  );
  return result.rows.map((row) => row['name']);
}

async function prismaTables(connectionString: string): Promise<readonly unknown[]> {
  const result = await sql(
    connectionString,
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'prisma' ORDER BY 1`,
  );
  return result.rows.map((row) => row['name']);
}

async function recordedPolicies(connectionString: string): Promise<readonly unknown[]> {
  const result = await sql(connectionString, 'SELECT policies FROM prisma.config');
  return result.rows.map((row) => row['policies']);
}

const MIGRATE_ONLY = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-with-consent',
    accessWidening: 'access-widening-with-consent',
  },
};

async function recordReleaseCandidatePolicies(
  connectionString: string,
  policies: unknown,
): Promise<void> {
  await sql(
    connectionString,
    `UPDATE prisma_contract.marker SET meta = $1::jsonb WHERE space = 'app'`,
    [JSON.stringify({ policies })],
  );
}

async function ledger(connectionString: string) {
  const result = await sql(
    connectionString,
    'SELECT space, migration_name, origin_core_hash, destination_core_hash FROM prisma.ledger ORDER BY id',
  );
  return result.rows;
}

async function userColumns(connectionString: string): Promise<readonly unknown[]> {
  const result = await sql(
    connectionString,
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user' ORDER BY 1`,
  );
  return result.rows.map((row) => row['column_name']);
}

/** Emits the base contract, writes the first migration, and builds the database a release candidate left after applying it. */
async function releaseCandidateProject(
  connectionString: string,
  createTempDir: () => string,
): Promise<{ readonly ctx: JourneyContext; readonly first: WrittenMigration }> {
  const ctx = setupJourney({ connectionString, createTempDir });
  const first = await planNext(ctx, 'contract-base', 'initial');
  await buildReleaseCandidateDatabase(connectionString, ctx, [first]);
  return { ctx, first };
}

/** Emits `variant` and plans the migration to it from the last one, or from the empty contract. */
async function planNext(
  ctx: JourneyContext,
  variant: ContractVariant,
  name: string,
  from?: WrittenMigration,
): Promise<WrittenMigration> {
  swapContract(ctx, variant);
  expect((await runContractEmit(ctx)).exitCode, `emit ${variant}`).toBe(0);
  const planned = await planMigrationAndSelfEmit(ctx, [
    '--name',
    name,
    ...(from === undefined ? [] : ['--from', from.dirName]),
  ]);
  expect(planned.exitCode, `plan ${name}`).toBe(0);
  return readMigration(ctx, latestMigrationDirName(ctx));
}

/**
 * A project with two migrations that a release candidate applied and signed with the hashes it
 * computed, by other rules than this release's: each ledger row and the signature name those hashes.
 */
async function signedByEarlierHashRules(connectionString: string, createTempDir: () => string) {
  const ctx = setupJourney({ connectionString, createTempDir });
  const first = await planNext(ctx, 'contract-base', 'initial');
  const second = await planNext(ctx, 'contract-additive', 'add-name', first);
  await buildReleaseCandidateDatabase(connectionString, ctx, [first, second]);
  await recordReleaseCandidatePolicies(connectionString, MIGRATE_ONLY);
  const earlierHashes = [`sha256:${'1'.repeat(64)}`, `sha256:${'2'.repeat(64)}`] as const;
  for (const [index, migration] of [first, second].entries()) {
    await sql(
      connectionString,
      'UPDATE prisma_contract.ledger SET destination_core_hash = $1 WHERE migration_name = $2',
      [earlierHashes[index], migration.dirName],
    );
  }
  await sql(connectionString, 'UPDATE prisma_contract.marker SET core_hash = $1', [
    earlierHashes[1],
  ]);
  return { ctx, first, second, earlierHashes };
}

withTempDir(({ createTempDir }) => {
  describe('db migrate on a database a release candidate set up', () => {
    const db = useDevDatabase();

    it(
      'renames the schema, moves every row and the policies, applies the pending migration from where the database is, and changes nothing on a second run',
      async () => {
        const { ctx, first } = await releaseCandidateProject(db.connectionString, createTempDir);
        await recordReleaseCandidatePolicies(db.connectionString, MIGRATE_ONLY);
        swapContract(ctx, 'contract-additive');
        expect((await runContractEmit(ctx)).exitCode, 'emit additive').toBe(0);
        const planned = await planMigrationAndSelfEmit(ctx, [
          '--name',
          'add-name',
          '--from',
          first.dirName,
        ]);
        expect(planned.exitCode, 'plan second').toBe(0);
        const second = readMigration(ctx, latestMigrationDirName(ctx));

        const migrate = await runMigrate(ctx);
        expect(migrate.exitCode, `db migrate: ${migrate.stderr}`).toBe(0);
        expect(migrate.stderr).toContain(BROUGHT_UP_TO_DATE);

        const expectedLedger = [
          {
            space: 'app',
            migration_name: first.dirName,
            origin_core_hash: EMPTY_CONTRACT_HASH,
            destination_core_hash: first.to,
          },
          {
            space: PRISMA_CONTRACT_SPACE_ID,
            migration_name: FIRST_PRISMA_TABLES_MIGRATION,
            origin_core_hash: EMPTY_CONTRACT_HASH,
            destination_core_hash: PRISMA_TABLES_HEAD,
          },
          {
            space: 'app',
            migration_name: second.dirName,
            origin_core_hash: first.to,
            destination_core_hash: second.to,
          },
        ];
        const expectedState = {
          schemas: ['prisma'],
          tables: ['config', 'contract', 'ledger', 'signatures'],
          policies: [MIGRATE_ONLY],
          signatures: [
            { space: PRISMA_CONTRACT_SPACE_ID, core_hash: PRISMA_TABLES_HEAD },
            { space: 'app', core_hash: second.to },
          ],
          ledger: expectedLedger,
          userColumns: ['email', 'id', 'name'],
        };
        const state = async () => ({
          schemas: await schemas(db.connectionString),
          tables: await prismaTables(db.connectionString),
          policies: await recordedPolicies(db.connectionString),
          signatures: await signatures(db.connectionString),
          ledger: await ledger(db.connectionString),
          userColumns: await userColumns(db.connectionString),
        });
        expect(await state()).toEqual(expectedState);

        const again = await runMigrate(ctx);
        expect(again.exitCode, `second db migrate: ${again.stderr}`).toBe(0);
        expect(again.stderr).not.toContain(BROUGHT_UP_TO_DATE);
        expect(await state()).toEqual(expectedState);

        const verify = await runDbVerify(ctx);
        expect(verify.exitCode, `db verify: ${verify.stderr}`).toBe(0);

        const log = await runMigrationLog(ctx, ['--json']);
        expect(log.exitCode, 'migration log').toBe(0);
        expect(
          parseJsonOutput<{ records: { spaceId: string; dirName: string }[] }>(log).records.map(
            ({ spaceId, dirName }) => ({ spaceId, dirName }),
          ),
        ).toEqual([
          { spaceId: 'app', dirName: first.dirName },
          { spaceId: 'app', dirName: second.dirName },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db migrate on a database a release candidate signed with hashes by its own rules, whose change policy permits only migrations', () => {
    const db = useDevDatabase();

    it(
      'moves the tables, then stops and points to the upgrade instructions, and signing as they say works',
      async () => {
        const { ctx, second } = await signedByEarlierHashRules(db.connectionString, createTempDir);

        const migrate = await runMigrate(ctx, ['--json']);

        expect(migrate.exitCode, 'db migrate').not.toBe(0);
        expect(await schemas(db.connectionString)).toEqual(['prisma']);
        expect(engineError(migrate)).toMatchObject({
          code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
          why: expect.stringContaining(EARLIER_HASH_RULES),
          nextActions: SIGN_AS_THE_UPGRADE_GUIDE_SAYS,
        });

        const sign = await runDbSign(ctx, ['--no-advance-ref', '--force']);
        expect(sign.exitCode, `db sign: ${sign.stderr}`).toBe(0);
        const again = await runMigrate(ctx);
        expect(again.exitCode, `db migrate after signing: ${again.stderr}`).toBe(0);
        expect(await signatures(db.connectionString)).toEqual([
          { space: PRISMA_CONTRACT_SPACE_ID, core_hash: PRISMA_TABLES_HEAD },
          { space: 'app', core_hash: second.to },
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db migrate with a migration pending, on a database a release candidate signed with hashes by its own rules', () => {
    const db = useDevDatabase();

    it(
      'points to the upgrade instructions on every run, and signing at the migration the database applied, as they say, applies the pending migration',
      async () => {
        const { ctx, first, second, earlierHashes } = await signedByEarlierHashRules(
          db.connectionString,
          createTempDir,
        );
        const third = await planNext(ctx, 'contract-v3', 'add-post', second);
        const advice = {
          code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
          why: expect.stringContaining(EARLIER_HASH_RULES),
          nextActions: SIGN_AS_THE_UPGRADE_GUIDE_SAYS,
        };

        const migrate = await runMigrate(ctx, ['--json']);
        expect(migrate.exitCode, 'db migrate').not.toBe(0);
        expect(await schemas(db.connectionString)).toEqual(['prisma']);
        expect(engineError(migrate)).toMatchObject(advice);

        const retried = await runMigrate(ctx, ['--json']);
        expect(retried.exitCode, 'db migrate again').not.toBe(0);
        expect(engineError(retried)).toMatchObject(advice);

        const sign = await runDbSign(ctx, [second.dirName, '--no-advance-ref', '--force']);
        expect(sign.exitCode, `db sign: ${sign.stderr}`).toBe(0);
        const again = await runMigrate(ctx);
        expect(again.exitCode, `db migrate after signing: ${again.stderr}`).toBe(0);
        expect({
          signatures: await signatures(db.connectionString),
          appLedger: (await ledger(db.connectionString)).filter((row) => row['space'] === 'app'),
          tables: await publicTables(db.connectionString),
        }).toEqual({
          signatures: [
            { space: PRISMA_CONTRACT_SPACE_ID, core_hash: PRISMA_TABLES_HEAD },
            { space: 'app', core_hash: third.to },
          ],
          appLedger: [
            {
              space: 'app',
              migration_name: first.dirName,
              origin_core_hash: EMPTY_CONTRACT_HASH,
              destination_core_hash: earlierHashes[0],
            },
            {
              space: 'app',
              migration_name: second.dirName,
              origin_core_hash: first.to,
              destination_core_hash: earlierHashes[1],
            },
            {
              space: 'app',
              migration_name: third.dirName,
              origin_core_hash: second.to,
              destination_core_hash: third.to,
            },
          ],
          tables: ['post', 'user'],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('commands that only read, on a database a release candidate set up', () => {
    const db = useDevDatabase();

    it(
      'say the records are not up to date, name the command for each way a project changes its database, and change nothing, even when db verify checks only the schema',
      async () => {
        const { ctx } = await releaseCandidateProject(db.connectionString, createTempDir);

        const verifyHuman = await runDbVerify(ctx);
        const verify = await runDbVerify(ctx, ['--json']);
        const verifySchemaOnly = await runDbVerify(ctx, ['--schema-only', '--json']);
        const status = await runMigrationStatus(ctx, ['--json']);
        const log = await runMigrationLog(ctx, ['--json']);
        const initDryRun = await runDbInit(ctx, ['--dry-run', '--json']);
        const updateDryRun = await runDbUpdate(ctx, ['--dry-run', '--json']);
        const migrateDryRun = await runMigrate(ctx, ['--dry-run', '--json']);

        for (const [name, run] of Object.entries({
          verify,
          verifySchemaOnly,
          status,
          log,
          initDryRun,
          updateDryRun,
          migrateDryRun,
        })) {
          expect(engineError(run), name).toMatchObject({
            code: PRISMA_CONTRACT_SPACE_BEHIND,
            nextActions: [
              expect.objectContaining({
                kind: 'run-command',
                command: expect.stringContaining('db migrate'),
              }),
              expect.objectContaining({
                kind: 'run-command',
                command: expect.stringContaining('db update'),
              }),
              expect.objectContaining({
                kind: 'run-command',
                command: expect.stringContaining('db sign'),
              }),
            ],
            meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
          });
        }
        const humanOutput = `${verifyHuman.stdout}${verifyHuman.stderr}`;
        for (const command of ['db migrate', 'db update', 'db sign']) {
          expect(humanOutput, command).toContain(command);
        }
        expect(await schemas(db.connectionString)).toEqual(['prisma_contract']);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db update on a database a release candidate set up, whose change policy permits only migrations', () => {
    const db = useDevDatabase();

    it(
      'renames the schema, moves the policy into prisma.config, and is refused by it',
      async () => {
        const { ctx } = await releaseCandidateProject(db.connectionString, createTempDir);
        await recordReleaseCandidatePolicies(db.connectionString, MIGRATE_ONLY);
        swapContract(ctx, 'contract-additive');
        expect((await runContractEmit(ctx)).exitCode, 'emit additive').toBe(0);

        const update = await runDbUpdate(ctx, ['--json']);

        expect(update.exitCode, 'db update').not.toBe(0);
        expect(engineError(update)).toMatchObject({ code: 'MIGRATION.CHANGE_POLICY_FORBIDS' });
        expect({
          schemas: await schemas(db.connectionString),
          policies: await recordedPolicies(db.connectionString),
          userColumns: await userColumns(db.connectionString),
        }).toEqual({
          schemas: ['prisma'],
          policies: [MIGRATE_ONLY],
          userColumns: ['email', 'id'],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db update on a database a release candidate set up', () => {
    const db = useDevDatabase();

    it(
      'renames the schema, keeps the rows, and updates the database from where it is',
      async () => {
        const { ctx, first } = await releaseCandidateProject(db.connectionString, createTempDir);
        swapContract(ctx, 'contract-additive');
        expect((await runContractEmit(ctx)).exitCode, 'emit additive').toBe(0);

        const update = await runDbUpdate(ctx);
        expect(update.exitCode, `db update: ${update.stderr}`).toBe(0);

        expect({
          schemas: await schemas(db.connectionString),
          spaces: (await signatures(db.connectionString)).map((row) => row['space']),
          firstLedgerRow: (await ledger(db.connectionString))[0],
          userColumns: await userColumns(db.connectionString),
        }).toEqual({
          schemas: ['prisma'],
          spaces: [PRISMA_CONTRACT_SPACE_ID, 'app'],
          firstLedgerRow: {
            space: 'app',
            migration_name: first.dirName,
            origin_core_hash: EMPTY_CONTRACT_HASH,
            destination_core_hash: first.to,
          },
          userColumns: ['email', 'id', 'name'],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db sign on a database a release candidate set up', () => {
    const db = useDevDatabase();

    it(
      'renames the schema and keeps the application row',
      async () => {
        const { ctx, first } = await releaseCandidateProject(db.connectionString, createTempDir);

        const sign = await runDbSign(ctx);
        expect(sign.exitCode, `db sign: ${sign.stderr}`).toBe(0);

        expect({
          schemas: await schemas(db.connectionString),
          signatures: await signatures(db.connectionString),
        }).toEqual({
          schemas: ['prisma'],
          signatures: [
            { space: PRISMA_CONTRACT_SPACE_ID, core_hash: PRISMA_TABLES_HEAD },
            { space: 'app', core_hash: first.to },
          ],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db init on a new database', () => {
    const db = useDevDatabase();

    it(
      "creates Prisma's tables in prisma, and later commands find nothing wrong with their row",
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });
        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);

        const init = await runDbInit(ctx);
        expect(init.exitCode, `db init: ${init.stderr}`).toBe(0);
        expect({
          schemas: await schemas(db.connectionString),
          spaces: (await signatures(db.connectionString)).map((row) => row['space']),
          prismaLedger: (await ledger(db.connectionString)).filter(
            (row) => row['space'] === PRISMA_CONTRACT_SPACE_ID,
          ),
        }).toEqual({
          schemas: ['prisma'],
          spaces: [PRISMA_CONTRACT_SPACE_ID, 'app'],
          prismaLedger: [
            {
              space: PRISMA_CONTRACT_SPACE_ID,
              migration_name: FIRST_PRISMA_TABLES_MIGRATION,
              origin_core_hash: EMPTY_CONTRACT_HASH,
              destination_core_hash: PRISMA_TABLES_HEAD,
            },
          ],
        });

        const verify = await runDbVerify(ctx);
        expect(verify.exitCode, `db verify: ${verify.stderr}`).toBe(0);
        const strict = await runDbVerify(ctx, ['--strict']);
        expect(strict.exitCode, `db verify --strict: ${strict.stderr}`).toBe(0);
        const update = await runDbUpdate(ctx);
        expect(update.exitCode, `db update: ${update.stderr}`).toBe(0);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe("db init on a new database that has a schema of the project's own named prisma", () => {
    const db = useDevDatabase();

    it(
      'stops, names what it found there and says what to do, and changes nothing',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });
        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
        await sql(db.connectionString, 'CREATE SCHEMA prisma');
        await sql(
          db.connectionString,
          'CREATE TABLE prisma.users (id int PRIMARY KEY, email text)',
        );
        await sql(
          db.connectionString,
          'CREATE VIEW prisma.emails AS SELECT email FROM prisma.users',
        );

        const init = await runDbInit(ctx);
        const output = `${init.stdout}${init.stderr}`;

        expect(init.exitCode).not.toBe(0);
        expect({
          summary: output.includes(
            'Schema "prisma" holds table prisma.users and view prisma.emails, which Prisma did not create.',
          ),
          explanation: output.includes(
            'If no model maps to a table in the schema, rename it with ALTER SCHEMA "prisma" RENAME TO <other schema>',
          ),
          objects: output.includes(
            'In this database, those objects are table prisma.users and view prisma.emails.',
          ),
          upgradeFraming: output.includes('could not be updated'),
          schemas: await schemas(db.connectionString),
          tables: (
            await sql(
              db.connectionString,
              "SELECT table_name FROM information_schema.tables WHERE table_schema = 'prisma' ORDER BY 1",
            )
          ).rows,
        }).toEqual({
          summary: true,
          explanation: true,
          objects: true,
          upgradeFraming: false,
          schemas: ['prisma'],
          tables: [{ table_name: 'emails' }, { table_name: 'users' }],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db init on a database a release candidate set up', () => {
    const db = useDevDatabase();

    it(
      'renames the schema, keeps the application row, and says so',
      async () => {
        const { ctx, first } = await releaseCandidateProject(db.connectionString, createTempDir);

        const init = await runDbInit(ctx);
        expect(init.exitCode, `db init: ${init.stderr}`).toBe(0);

        expect({
          broughtUpToDate: init.stderr.includes(BROUGHT_UP_TO_DATE),
          schemas: await schemas(db.connectionString),
          signatures: await signatures(db.connectionString),
        }).toEqual({
          broughtUpToDate: true,
          schemas: ['prisma'],
          signatures: [
            { space: PRISMA_CONTRACT_SPACE_ID, core_hash: PRISMA_TABLES_HEAD },
            { space: 'app', core_hash: first.to },
          ],
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db migrate on a database whose tables are in a form from before the release candidates', () => {
    const db = useDevDatabase();

    it(
      'stops db migrate with an error that names the table and points at the upgrade instructions, and changes nothing',
      async () => {
        const { ctx } = await releaseCandidateProject(db.connectionString, createTempDir);
        await sql(db.connectionString, 'ALTER TABLE prisma_contract.marker DROP COLUMN app_tag');

        const migrate = await runMigrate(ctx, ['--json']);

        expect(migrate.exitCode).not.toBe(0);
        expect(engineError(migrate)).toMatchObject({
          code: 'MIGRATION.PRECHECK_FAILED',
          summary:
            'Prisma could not bring the records it keeps for itself in this database up to date',
          why: expect.stringContaining('"prisma_contract"."marker"'),
          nextActions: [expect.objectContaining({ kind: 'open-url', url: UPGRADE_INSTRUCTIONS })],
        });
        expect(await schemas(db.connectionString)).toEqual(['prisma_contract']);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe("db migrate on a database a release candidate set up, where a view depends on the release candidate's prisma_contract.marker", () => {
    const db = useDevDatabase();

    it(
      'stops, names the view with its schema in the message a person reads, and changes nothing',
      async () => {
        const { ctx } = await releaseCandidateProject(db.connectionString, createTempDir);
        await sql(
          db.connectionString,
          'CREATE VIEW public.marker_view AS SELECT space, core_hash FROM prisma_contract.marker',
        );

        const migrate = await runMigrate(ctx);

        expect(migrate.exitCode).not.toBe(0);
        expect(`${migrate.stdout}${migrate.stderr}`).toContain(
          'In this database, those objects are view public.marker_view.',
        );
        expect(await schemas(db.connectionString)).toEqual(['prisma_contract']);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('db sign on a database whose tables are in a form from before the release candidates', () => {
    const db = useDevDatabase();

    it(
      'stops the same way',
      async () => {
        const { ctx } = await releaseCandidateProject(db.connectionString, createTempDir);
        await sql(
          db.connectionString,
          'ALTER TABLE prisma_contract.ledger ALTER COLUMN operations DROP NOT NULL',
        );

        const sign = await runDbSign(ctx, ['--json']);

        expect(sign.exitCode).not.toBe(0);
        expect(engineError(sign)).toMatchObject({
          code: 'MIGRATION.PRECHECK_FAILED',
          why: expect.stringContaining('"prisma_contract"."ledger"'),
          nextActions: [expect.objectContaining({ kind: 'open-url', url: UPGRADE_INSTRUCTIONS })],
        });
        expect(await schemas(db.connectionString)).toEqual(['prisma_contract']);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('commands that list spaces, on a database that has the Prisma contract space', () => {
    const db = useDevDatabase();

    it(
      'do not list it',
      async () => {
        const ctx = setupJourney({ connectionString: db.connectionString, createTempDir });
        expect((await runContractEmit(ctx)).exitCode, 'emit').toBe(0);
        expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode, 'plan').toBe(
          0,
        );
        const migrate = await runMigrate(ctx, ['--json']);
        expect(migrate.exitCode, `db migrate: ${migrate.stderr}`).toBe(0);
        const sign = await runDbSign(ctx, ['--json']);
        expect(sign.exitCode, `db sign: ${sign.stderr}`).toBe(0);
        const status = await runMigrationStatus(ctx, ['--json']);
        expect(status.exitCode, `migration status: ${status.stderr}`).toBe(0);

        expect((await signatures(db.connectionString)).map((row) => row['space'])).toEqual([
          PRISMA_CONTRACT_SPACE_ID,
          'app',
        ]);
        expect({
          migrate: LISTS_PRISMA_CONTRACT_SPACE.test(migrate.stdout),
          sign: LISTS_PRISMA_CONTRACT_SPACE.test(sign.stdout),
          status: LISTS_PRISMA_CONTRACT_SPACE.test(status.stdout),
        }).toEqual({ migrate: false, sign: false, status: false });
        expect(sign.stdout).toMatch(/"spaceId":\s*"app"/);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
