/**
 * `db.ledgerContracts` on SQLite, whose family keeps no contract store: `true` refuses before any change, through the command line and the control client; unset stores nothing and warns of nothing.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteControlClient } from '@internal/sqlite/control';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from './utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  planMigrationAndSelfEmit,
  runContractEmit,
  runMigrate,
  runOnEngine,
  sqlitePslConfigFixture,
  timeouts,
} from './utils/journey-test-helpers';

const FROM_PSL = `// use prisma-8

model User {
  id Int @id
}
`;

const TO_PSL = `// use prisma-8

model User {
  id   Int     @id
  name String?
}
`;

type SqliteProject = JourneyContext & { readonly dbPath: string };

function writeConfig(ctx: SqliteProject, ledgerContracts: boolean | undefined): void {
  const db =
    ledgerContracts === undefined
      ? `db: { connection: '${ctx.dbPath}' }`
      : `db: { connection: '${ctx.dbPath}', ledgerContracts: ${ledgerContracts} }`;
  const config = readFileSync(sqlitePslConfigFixture, 'utf-8').replace(
    "db: { connection: '{{DB_PATH}}' }",
    () => db,
  );
  expect(config, 'the fixture config names the database').toContain(db);
  writeFileSync(ctx.configPath, config, 'utf-8');
}

async function setupProject(
  createTempDir: () => string,
  ledgerContracts: boolean | undefined,
): Promise<SqliteProject> {
  const testDir = createTempDir();
  const ctx: SqliteProject = {
    testDir,
    configPath: join(testDir, 'prisma.config.ts'),
    outputDir: testDir,
    dbPath: join(testDir, 'store-contracts.db'),
  };
  writeConfig(ctx, ledgerContracts);
  writeProjectManifest(testDir);
  await emitContract(ctx, FROM_PSL);
  const planned = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
  expect(planned.exitCode, `plan initial: ${planned.stderr}`).toBe(0);
  return ctx;
}

async function emitContract(ctx: JourneyContext, psl: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), psl, 'utf-8');
  const emitted = await runContractEmit(ctx);
  expect(emitted.exitCode, `emit: ${emitted.stderr}`).toBe(0);
}

/** Every table and every row of Prisma's own tables, to tell whether a command changed the database. */
function databaseState(dbPath: string): Record<string, unknown> {
  const db = new DatabaseSync(dbPath);
  try {
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all()
      .map((row) => String(row['name']));
    return Object.fromEntries(
      tables.map((table) => [
        table,
        table.startsWith('prisma_') ? db.prepare(`SELECT * FROM "${table}"`).all() : 'user table',
      ]),
    );
  } finally {
    db.close();
  }
}

const COMMANDS = [
  ['db', 'migrate'],
  ['db', 'migrate', '--dry-run'],
  ['db', 'init'],
  ['db', 'init', '--dry-run'],
  ['db', 'update'],
  ['db', 'update', '--dry-run'],
] as const;

function migrationTo(ctx: JourneyContext, dirName: string): string {
  const manifest = JSON.parse(
    readFileSync(join(ctx.testDir, 'migrations', 'app', dirName, 'migration.json'), 'utf-8'),
  ) as { readonly to: string };
  return manifest.to;
}

withTempDir(({ createTempDir }) => {
  describe('ledgerContracts: true on SQLite', () => {
    it.each(COMMANDS.map((argv) => [argv.join(' '), argv] as const))(
      '%s refuses before it connects, so no database file is created',
      async (_command, argv) => {
        const ctx = await setupProject(createTempDir, true);

        const refused = await runOnEngine(ctx, [...argv, '--json']);

        expect({
          code: engineError(refused)?.code,
          databaseFileExists: existsSync(ctx.dbPath),
        }).toEqual({ code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED', databaseFileExists: false });
      },
      timeouts.spinUpPpgDev,
    );

    it.each(COMMANDS.map((argv) => [argv.join(' '), argv] as const))(
      '%s refuses with nothing pending and leaves the database as it was',
      async (_command, argv) => {
        const ctx = await setupProject(createTempDir, undefined);
        const migrated = await runMigrate(ctx);
        expect(migrated.exitCode, `migrate: ${migrated.stderr}`).toBe(0);
        const before = databaseState(ctx.dbPath);
        expect(Object.keys(before)).toContain('prisma_signatures');
        writeConfig(ctx, true);

        const refused = await runOnEngine(ctx, [...argv, '--json']);

        expect({
          code: engineError(refused)?.code,
          database: databaseState(ctx.dbPath),
        }).toEqual({ code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED', database: before });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'refuses through the control client before the Prisma contract space step runs',
      async () => {
        const ctx = await setupProject(createTempDir, undefined);
        const client = createSqliteControlClient({ connection: ctx.dbPath });
        try {
          await client.connect();
          await expect(
            client.bringPrismaContractSpaceUpToDate({ ledgerContracts: true }),
          ).rejects.toMatchObject({ code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED' });
        } finally {
          await client.close();
        }
        expect(databaseState(ctx.dbPath)).toEqual({});
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('ledgerContracts: true on SQLite, through the control client', () => {
    const failureCode = (result: {
      readonly ok: boolean;
      readonly failure?: { readonly code: string };
    }) => result.failure?.code;
    const runOptions = (ctx: SqliteProject) => ({
      ledgerContracts: true,
      contract: JSON.parse(readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8')),
      migrationsDir: join(ctx.testDir, 'migrations'),
      invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
      connection: ctx.dbPath,
    });
    const calls = [
      [
        'dbInit',
        (client: ReturnType<typeof createSqliteControlClient>, ctx: SqliteProject) =>
          client.dbInit({ ...runOptions(ctx), mode: 'apply' }).then(failureCode),
      ],
      [
        'dbUpdate',
        (client: ReturnType<typeof createSqliteControlClient>, ctx: SqliteProject) =>
          client
            .dbUpdate({ ...runOptions(ctx), mode: 'apply', answerQuestions: async () => [] })
            .then(failureCode),
      ],
      [
        'migrate',
        (client: ReturnType<typeof createSqliteControlClient>, ctx: SqliteProject) =>
          client.migrate(runOptions(ctx)).then(failureCode),
      ],
    ] as const;

    it.each(calls)(
      '%s refuses before it connects, so no database file is created',
      async (_method, call) => {
        const ctx = await setupProject(createTempDir, undefined);
        const client = createSqliteControlClient({ connection: ctx.dbPath });
        try {
          expect({
            code: await call(client, ctx),
            databaseFileExists: existsSync(ctx.dbPath),
          }).toEqual({ code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED', databaseFileExists: false });
        } finally {
          await client.close();
        }
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'bringPrismaContractSpaceUpToDate refuses before it connects, so no database file is created',
      async () => {
        const ctx = await setupProject(createTempDir, undefined);
        const client = createSqliteControlClient({ connection: ctx.dbPath });
        try {
          await expect(
            client.bringPrismaContractSpaceUpToDate({ ledgerContracts: true }),
          ).rejects.toMatchObject({ code: 'MIGRATION.CONTRACT_STORE_UNSUPPORTED' });
        } finally {
          await client.close();
        }
        expect(existsSync(ctx.dbPath)).toBe(false);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('ledgerContracts unset on SQLite', () => {
    it(
      'migrates past an unreadable snapshot without a warning, and reads no contract store',
      async () => {
        const ctx = await setupProject(createTempDir, undefined);
        const initial = latestMigrationDirName(ctx);
        await emitContract(ctx, TO_PSL);
        const planned = await planMigrationAndSelfEmit(ctx, [
          '--name',
          'add-name',
          '--from',
          migrationTo(ctx, initial),
        ]);
        expect(planned.exitCode, `plan add-name: ${planned.stderr}`).toBe(0);
        const snapshot = join(
          ctx.testDir,
          'migrations',
          'snapshots',
          migrationTo(ctx, initial),
          'contract.json',
        );
        writeFileSync(snapshot, '{ "truncated": ');
        const unrecorded: unknown[] = [];

        const client = createSqliteControlClient({ connection: ctx.dbPath });
        try {
          const migrated = await client.migrate({
            contract: JSON.parse(readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8')),
            migrationsDir: join(ctx.testDir, 'migrations'),
            invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
            onUnrecordedSnapshot: (snapshotNotStored) => unrecorded.push(snapshotNotStored),
          });
          const read = await client.readContract(migrationTo(ctx, latestMigrationDirName(ctx)));

          expect({
            migrated: migrated.ok ? migrated.value.migrationsApplied : migrated.failure.code,
            unrecorded,
            read,
          }).toEqual({ migrated: 2, unrecorded: [], read: { kind: 'unsupported' } });
        } finally {
          await client.close();
        }
      },
      timeouts.spinUpPpgDev,
    );
  });
});
