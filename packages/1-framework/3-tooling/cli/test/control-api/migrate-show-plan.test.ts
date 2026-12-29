import { mkdir, rm, writeFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import type { MigrationPlanOperation } from '@internal/framework-components/control';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { formatMigrationDirName } from '@internal/migration-tools/migration-reading';
import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeMigrateShowPlan } from '../../src/control-api/operations/migrate-show';
import { createTestProjectDir } from '../utils/test-project-dir';

const mocks = vi.hoisted(() => ({
  createControlClient: vi.fn(),
}));

vi.mock('../../src/control-api/client', () => ({
  createControlClient: mocks.createControlClient,
}));

const HASH_A = `${'a'.repeat(64)}`;
const HASH_B = `${'b'.repeat(64)}`;

function contractJsonForHash(storageHash: string): Record<string, unknown> {
  return {
    formatVersion: 1,
    targetFamily: 'sql',
    target: 'postgres',
    storage: { storageHash, namespaces: {} },
    models: {},
  };
}

describe('executeMigrateShowPlan', () => {
  let tempDir: string;
  let migrationsDir: string;
  let appMigrationsDir: string;
  let config: PrismaConfig;
  let firstDirName: string;
  let firstMigrationHash: string;
  let secondDirName: string;
  let secondMigrationHash: string;

  async function writeAttestedMigration(opts: {
    from: string | null;
    to: string;
    timestamp: Date;
    slug: string;
    ops?: MigrationPlanOperation[];
  }): Promise<{ dirName: string; migrationHash: string }> {
    const baseMetadata: Omit<MigrationMetadata, 'migrationHash'> = {
      from: opts.from,
      to: opts.to,
      providedInvariants: [],
      createdAt: opts.timestamp.toISOString(),
    };
    const ops: MigrationPlanOperation[] = opts.ops ?? [
      {
        id: `table.${opts.slug}`,
        label: `Create table "${opts.slug}"`,
        operationClass: 'additive',
      },
    ];
    const migrationHash = computeMigrationHash(baseMetadata, ops);
    const dirName = formatMigrationDirName(opts.timestamp, opts.slug);
    await writeMigrationPackage(
      join(appMigrationsDir, dirName),
      { ...baseMetadata, migrationHash },
      ops,
    );
    return { dirName, migrationHash };
  }

  beforeEach(async () => {
    mocks.createControlClient.mockReset();
    tempDir = createTestProjectDir('migrate-show-plan');
    migrationsDir = join(tempDir, 'migrations');
    appMigrationsDir = join(migrationsDir, 'app');
    await mkdir(join(appMigrationsDir, 'refs'), { recursive: true });
    await writeFile(join(tempDir, 'contract.json'), JSON.stringify(contractJsonForHash(HASH_B)));

    const first = await writeAttestedMigration({
      from: null,
      to: HASH_A,
      timestamp: new Date(2026, 0, 1, 10, 0),
      slug: 'add_user',
    });
    firstDirName = first.dirName;
    firstMigrationHash = first.migrationHash;
    const second = await writeAttestedMigration({
      from: HASH_A,
      to: HASH_B,
      timestamp: new Date(2026, 0, 2, 10, 0),
      slug: 'add_post',
    });
    secondDirName = second.dirName;
    secondMigrationHash = second.migrationHash;

    config = {
      family: {
        familyId: 'sql',
        create: vi.fn().mockReturnValue({
          deserializeContract: (json: unknown) => json,
          accessChangesOf: () => [],
        }),
      },
      target: {
        id: 'postgres',
        familyId: 'sql',
        targetId: 'postgres',
        kind: 'target',
        migrations: {},
      },
      contract: { output: join(tempDir, 'contract.json') },
      migrations: { dir: 'migrations' },
    } as unknown as PrismaConfig;
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  function signatureAt(storageHash: string) {
    return { storageHash, profileHash: storageHash, updatedAt: new Date(0), invariants: [] };
  }

  const clientsCreated: unknown[] = [];
  beforeEach(() => {
    clientsCreated.length = 0;
  });

  /** Previews against a database whose app space is at `appAt`, or holds no signature when it is undefined. */
  function previewOf(args: {
    readonly appAt?: string;
    readonly to?: string;
    readonly onPreflightComplete?: () => void;
    readonly config?: PrismaConfig;
  }) {
    const client = {
      connect: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
      readAllSignatures: vi.fn(
        async () => new Map(args.appAt === undefined ? [] : [['app', signatureAt(args.appAt)]]),
      ),
      readDatabaseConfig: vi.fn(async () => ({ policies: undefined })),
      readLedger: vi.fn(async () => []),
    };
    return executeMigrateShowPlan({
      config: {
        ...(args.config ?? config),
        driver: {},
        db: { connection: 'postgres://db', ...(args.config ?? config).db },
      } as PrismaConfig,
      cwd: tempDir,
      invocation: { cwd: tempDir, configPath: undefined, dbGiven: false },
      createClient: () => {
        clientsCreated.push(client);
        return client as never;
      },
      ...(args.to === undefined ? {} : { to: args.to }),
      ...(args.onPreflightComplete === undefined
        ? {}
        : { onPreflightComplete: args.onPreflightComplete }),
    });
  }

  it('computes the ordered path from the contract the database is at', async () => {
    const result = await previewOf({ appAt: HASH_A });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.migrations).toEqual([
        {
          spaceId: 'app',
          dirName: secondDirName,
          migrationHash: secondMigrationHash,
          from: HASH_A,
          to: HASH_B,
        },
      ]);
      expect(result.value.summary).toBe('1 migration will run');
      expect(result.value.databaseSignatureHashBySpace).toEqual(new Map([['app', HASH_A]]));
      expect(result.value.contractHash).toBe(HASH_B);
    }
  });

  it('plans every migration for a database with no signature', async () => {
    const result = await previewOf({});

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.migrations.map((m) => m.dirName)).toEqual([firstDirName, secondDirName]);
      expect(result.value.migrations.map((m) => m.migrationHash)).toEqual([
        firstMigrationHash,
        secondMigrationHash,
      ]);
    }
  });

  describe('refusing what db migrate refuses before it runs any operation', () => {
    it('refuses a migration whose migration.ts still has placeholders', async () => {
      await rm(join(appMigrationsDir, secondDirName), { recursive: true });
      const unfilled = await writeAttestedMigration({
        from: HASH_A,
        to: HASH_B,
        timestamp: new Date(2026, 0, 2, 10, 0),
        slug: 'add_post',
        ops: [],
      });
      await writeFile(
        join(appMigrationsDir, unfilled.dirName, 'migration.ts'),
        "import { placeholder } from '@prisma/orm/migration';\nexport default placeholder('backfill');\n",
      );

      const result = await previewOf({ appAt: HASH_A });

      expect(result.ok ? undefined : result.failure.code).toBe('MIGRATION.UNFILLED_PLACEHOLDER');
    });

    it('refuses a migration whose contract cannot be stored, under db.ledgerContracts: true', async () => {
      const storing = {
        ...config,
        family: {
          familyId: 'sql',
          create: vi.fn().mockReturnValue({
            deserializeContract: (json: unknown) => json,
            accessChangesOf: () => [],
            readContract: async () => undefined,
          }),
        },
        db: { ledgerContracts: true },
      } as unknown as PrismaConfig;

      const result = await previewOf({ appAt: HASH_A, config: storing });

      expect(result.ok ? undefined : result.failure.code).toBe(
        'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
      );
    });
  });

  it('refuses without a database connection, asking for one', async () => {
    const result = await executeMigrateShowPlan({
      config: { ...config, driver: {} } as PrismaConfig,
      cwd: tempDir,
      invocation: { cwd: tempDir, configPath: undefined, dbGiven: false },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope().code).toBe(
      'CONFIG.DB_CONNECTION_REQUIRED',
    );
    expect(mocks.createControlClient).not.toHaveBeenCalled();
  });

  function planThenApplyCommands(
    result: Awaited<ReturnType<typeof executeMigrateShowPlan<never>>>,
  ): readonly (string | undefined)[] | undefined {
    if (result.ok) return undefined;
    const commands = result.failure.nextActions?.map((action) =>
      action.kind === 'run-command' ? action.command : undefined,
    );
    const deploy = commands?.findIndex((command) => command?.startsWith('{bin} db migrate')) ?? -1;
    return commands?.slice(0, deploy + 1);
  }

  it('advises --to with the hash when no path reaches a contract a migration names', async () => {
    const result = await previewOf({ appAt: HASH_B, to: HASH_A });

    expect(planThenApplyCommands(result)).toEqual([
      `{bin} migration plan --from ${HASH_B} --to ${HASH_A}`,
      `{bin} db migrate --to ${HASH_A}`,
    ]);
  });

  it('advises a plan on top, then moving the ref, when the target is a ref the database has passed', async () => {
    await writeFile(
      join(appMigrationsDir, 'refs', 'staging.json'),
      JSON.stringify({ formatVersion: 1, hash: HASH_A, invariants: [] }),
    );

    const result = await previewOf({ appAt: HASH_B, to: 'staging' });

    expect(planThenApplyCommands(result)).toEqual([
      undefined,
      `{bin} migration plan --from ${HASH_B} --name <name>`,
      'node <migration directory>/migration.ts',
      '{bin} migration ref set staging <new migration>',
      '{bin} db migrate --to staging',
    ]);
  });

  it('advises no --to when no path reaches the emitted contract', async () => {
    const emitted = 'c'.repeat(64);
    await writeFile(join(tempDir, 'contract.json'), JSON.stringify(contractJsonForHash(emitted)));

    const result = await previewOf({ appAt: HASH_B });

    expect(result.ok ? undefined : result.failure.meta).toMatchObject({ targetHash: emitted });
    expect(planThenApplyCommands(result)).toEqual([
      `{bin} migration plan --from ${HASH_B}`,
      'node <migration directory>/migration.ts',
      '{bin} migration ref set <ref> <new migration>',
      '{bin} db migrate',
    ]);
  });

  it('advises no --to when the target is given as @contract', async () => {
    const emitted = 'c'.repeat(64);
    await writeFile(join(tempDir, 'contract.json'), JSON.stringify(contractJsonForHash(emitted)));

    const result = await previewOf({ appAt: HASH_B, to: '@contract' });

    expect(planThenApplyCommands(result)).toEqual([
      `{bin} migration plan --from ${HASH_B}`,
      'node <migration directory>/migration.ts',
      '{bin} migration ref set <ref> <new migration>',
      '{bin} db migrate',
    ]);
  });

  it('fires onPreflightComplete exactly once, before it connects', async () => {
    const constructedBefore: boolean[] = [];
    const onPreflightComplete = vi.fn(() => {
      constructedBefore.push(clientsCreated.length > 0);
    });

    const result = await previewOf({ appAt: HASH_A, onPreflightComplete });

    expect(result.ok).toBe(true);
    expect(onPreflightComplete).toHaveBeenCalledTimes(1);
    expect(onPreflightComplete).toHaveBeenCalledWith({
      configPath: expect.any(String),
      migrationsRelative: expect.any(String),
      dbConnection: 'postgres://db',
    });
    expect(constructedBefore).toEqual([false]);
  });

  describe('naming the signatures of spaces the project no longer has', () => {
    const LEFTOVER_HASH = 'c'.repeat(64);

    async function dryRun(args: {
      readonly appAt: string;
      readonly to?: string;
      readonly permitPolicyChange?: boolean;
    }) {
      await mkdir(join(migrationsDir, 'snapshots', LEFTOVER_HASH), { recursive: true });
      const client = {
        connect: vi.fn(async () => undefined),
        close: vi.fn(async () => undefined),
        readAllSignatures: vi.fn(
          async () =>
            new Map([
              ['app', signatureAt(args.appAt)],
              ['pgvector', signatureAt(LEFTOVER_HASH)],
            ]),
        ),
        readDatabaseConfig: vi.fn(async () => ({ policies: undefined })),
        readLedger: vi.fn(async () => []),
      };
      const result = await executeMigrateShowPlan({
        config: { ...config, driver: {}, db: { connection: 'postgres://db' } } as PrismaConfig,
        cwd: tempDir,
        invocation: { cwd: tempDir, configPath: undefined, dbGiven: true },
        createClient: () => client as never,
        ...(args.to === undefined ? {} : { to: args.to }),
        ...(args.permitPolicyChange === true ? { permitPolicyChange: true } : {}),
      });
      return result.ok ? result.value.signaturesToRemove : result.failure.message;
    }

    it('names them when migrations would run', async () => {
      expect(await dryRun({ appAt: HASH_A })).toEqual([
        { space: 'pgvector', storageHash: LEFTOVER_HASH },
      ]);
    });

    it('names them when the run would only record the policies', async () => {
      await writeRef(join(appMigrationsDir, 'refs'), 'production', {
        hash: HASH_B,
        invariants: [],
        policies: { change: ['migrate'] },
      });
      expect(await dryRun({ appAt: HASH_B, to: 'production', permitPolicyChange: true })).toEqual([
        { space: 'pgvector', storageHash: LEFTOVER_HASH },
      ]);
    });

    it('says nothing of them when the database is up to date, since no runner runs', async () => {
      expect(await dryRun({ appAt: HASH_B })).toBeUndefined();
    });
  });
});
