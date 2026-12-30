/**
 * `ledgerContracts` through the control client on PostgreSQL, whose family keeps a contract store in `prisma.contract`.
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { createPostgresControlClient } from '@internal/postgres/control';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from './utils/cli-test-helpers';
import {
  getLatestMigrationDir,
  type JourneyContext,
  planMigrationAndSelfEmit,
  runContractEmit,
  setupJourney,
  sql,
  swapContract,
} from './utils/journey-test-helpers';

function migrationTo(ctx: JourneyContext, dirName: string): string {
  const manifest = JSON.parse(
    readFileSync(join(ctx.testDir, 'migrations', 'app', dirName, 'migration.json'), 'utf-8'),
  ) as { readonly to: string };
  return manifest.to;
}

function snapshotOf(ctx: JourneyContext, dirName: string): string {
  return join(ctx.testDir, 'migrations', 'snapshots', migrationTo(ctx, dirName), 'contract.json');
}

/** A snapshot that is present but is not JSON, so no contract can be read from it. */
function makeUnreadable(path: string): void {
  writeFileSync(path, '{ "truncated": ');
}

async function planInitial(ctx: JourneyContext): Promise<string> {
  expect((await runContractEmit(ctx)).exitCode).toBe(0);
  expect((await planMigrationAndSelfEmit(ctx, ['--name', 'initial'])).exitCode).toBe(0);
  return getLatestMigrationDir(ctx) ?? '';
}

/** Two migrations, the first of whose snapshot this release cannot read, or is missing. */
async function planTwoWithBrokenFirstSnapshot(
  ctx: JourneyContext,
  broken: 'unreadable' | 'missing',
): Promise<string> {
  const initial = await planInitial(ctx);
  swapContract(ctx, 'contract-additive');
  expect((await runContractEmit(ctx)).exitCode).toBe(0);
  expect(
    (
      await planMigrationAndSelfEmit(ctx, [
        '--name',
        'add-name',
        '--from',
        migrationTo(ctx, initial),
      ])
    ).exitCode,
  ).toBe(0);
  if (broken === 'unreadable') makeUnreadable(snapshotOf(ctx, initial));
  else rmSync(snapshotOf(ctx, initial));
  return initial;
}

async function storedContracts(connectionString: string): Promise<readonly unknown[]> {
  const { rows } = await sql(connectionString, 'select core_hash from prisma.contract order by 1');
  return rows.map((row) => row['core_hash']);
}

async function ledgerHashes(connectionString: string, space: string): Promise<readonly unknown[]> {
  const { rows } = await sql(
    connectionString,
    'select destination_core_hash from prisma.ledger where space = $1 order by id',
    [space],
  );
  return rows.map((row) => row['destination_core_hash']);
}

/** Each stored contract as a contract document: its format version, and whether the target's serializer reads it. */
async function storedDocuments(
  connectionString: string,
): Promise<readonly { readonly formatVersion: unknown; readonly reads: boolean }[]> {
  const { rows } = await sql(connectionString, 'select contract_json from prisma.contract');
  return rows.map((row) => {
    const document = row['contract_json'] as Record<string, unknown>;
    let reads = true;
    try {
      postgresTargetDescriptor.contractSerializer.deserializeContract(document);
    } catch {
      reads = false;
    }
    return { formatVersion: document['formatVersion'], reads };
  });
}

function emittedContract(ctx: JourneyContext): unknown {
  return JSON.parse(readFileSync(join(ctx.testDir, 'output', 'contract.json'), 'utf-8'));
}

withTempDir(({ createTempDir }) => {
  describe('the control client storing contracts on PostgreSQL', () => {
    it.each([
      { ledgerContracts: undefined, storesTheMigrations: true },
      { ledgerContracts: false, storesTheMigrations: false },
      { ledgerContracts: true, storesTheMigrations: true },
    ])(
      'migrate with ledgerContracts: $ledgerContracts stores the migration contracts: $storesTheMigrations, and never the Prisma contract space',
      async ({ ledgerContracts, storesTheMigrations }) => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          const initial = await planInitial(ctx);
          const appHash = migrationTo(ctx, initial);

          const client = createPostgresControlClient({ connection: connectionString });
          const migrated = await client
            .migrate({
              contract: JSON.parse(
                readFileSync(join(ctx.testDir, 'output', 'contract.json'), 'utf-8'),
              ),
              migrationsDir: join(ctx.testDir, 'migrations'),
              invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
              ...(ledgerContracts === undefined ? {} : { ledgerContracts }),
            })
            .finally(() => client.close());

          const prismaSpaceHashes = await ledgerHashes(connectionString, PRISMA_CONTRACT_SPACE_ID);
          expect(prismaSpaceHashes.length, 'the Prisma contract space ran').toBeGreaterThan(0);
          expect({
            migrated: migrated.ok ? migrated.value.migrationsApplied : migrated.failure.code,
            appLedger: await ledgerHashes(connectionString, 'app'),
            stored: await storedContracts(connectionString),
          }).toEqual({
            migrated: 1,
            appLedger: [appHash],
            stored: storesTheMigrations ? [appHash] : [],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'db init and db update store each contract as a contract document',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          expect((await runContractEmit(ctx)).exitCode).toBe(0);
          const invocation = { cwd: ctx.testDir, configPath: undefined, dbGiven: false };
          const migrationsDir = join(ctx.testDir, 'migrations');

          const client = createPostgresControlClient({ connection: connectionString });
          try {
            const initialised = await client.dbInit({
              contract: emittedContract(ctx),
              mode: 'apply',
              migrationsDir,
              invocation,
            });
            expect(initialised.ok).toBe(true);
            swapContract(ctx, 'contract-additive');
            expect((await runContractEmit(ctx)).exitCode).toBe(0);
            const updated = await client.dbUpdate({
              contract: emittedContract(ctx),
              mode: 'apply',
              migrationsDir,
              invocation,
              answerQuestions: async () => [],
            });
            expect(updated.ok).toBe(true);
          } finally {
            await client.close();
          }

          expect(await storedDocuments(connectionString)).toEqual([
            { formatVersion: 1, reads: true },
            { formatVersion: 1, reads: true },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'reads a stored contract back, and finds none under a hash it did not store',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          const initial = await planInitial(ctx);
          const appHash = migrationTo(ctx, initial);
          const snapshot = JSON.parse(readFileSync(snapshotOf(ctx, initial), 'utf-8')) as unknown;

          const client = createPostgresControlClient({ connection: connectionString });
          try {
            const migrated = await client.migrate({
              contract: JSON.parse(
                readFileSync(join(ctx.testDir, 'output', 'contract.json'), 'utf-8'),
              ),
              migrationsDir: join(ctx.testDir, 'migrations'),
              invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
            });
            expect(migrated.ok).toBe(true);
            const [prismaSpaceHash] = await ledgerHashes(
              connectionString,
              PRISMA_CONTRACT_SPACE_ID,
            );

            expect({
              stored: await client.readContract(appHash),
              prismaContractSpace: await client.readContract(String(prismaSpaceHash)),
              other: await client.readContract(`sha256:${'0'.repeat(64)}`),
            }).toEqual({
              stored: { kind: 'found', contractJson: snapshot },
              prismaContractSpace: { kind: 'missing' },
              other: { kind: 'missing' },
            });
          } finally {
            await client.close();
          }
        });
      },
      timeouts.spinUpPpgDev,
    );

    it.each([
      { ledgerContracts: undefined, warned: true },
      { ledgerContracts: false, warned: false },
    ])(
      'migrate with ledgerContracts: $ledgerContracts past an unreadable snapshot warns: $warned',
      async ({ ledgerContracts, warned }) => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          const initial = await planTwoWithBrokenFirstSnapshot(ctx, 'unreadable');
          const unrecorded: { spaceId: string; dirName: string }[] = [];

          const client = createPostgresControlClient({ connection: connectionString });
          const migrated = await client
            .migrate({
              contract: JSON.parse(
                readFileSync(join(ctx.testDir, 'output', 'contract.json'), 'utf-8'),
              ),
              migrationsDir: join(ctx.testDir, 'migrations'),
              invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
              onUnrecordedSnapshot: ({ spaceId, dirName }) => unrecorded.push({ spaceId, dirName }),
              ...(ledgerContracts === undefined ? {} : { ledgerContracts }),
            })
            .finally(() => client.close());

          expect({
            migrated: migrated.ok ? migrated.value.migrationsApplied : migrated.failure.code,
            unrecorded,
          }).toEqual({
            migrated: 2,
            unrecorded: warned ? [{ spaceId: 'app', dirName: initial }] : [],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it.each(['unreadable', 'missing'] as const)(
      'migrate with ledgerContracts: true refuses a %s snapshot before it applies any migration',
      async (broken) => {
        await withDevDatabase(async ({ connectionString }) => {
          const ctx = setupJourney({ connectionString, createTempDir });
          const initial = await planTwoWithBrokenFirstSnapshot(ctx, broken);

          const client = createPostgresControlClient({ connection: connectionString });
          const migrated = await client
            .migrate({
              contract: JSON.parse(
                readFileSync(join(ctx.testDir, 'output', 'contract.json'), 'utf-8'),
              ),
              migrationsDir: join(ctx.testDir, 'migrations'),
              invocation: { cwd: ctx.testDir, configPath: undefined, dbGiven: false },
              ledgerContracts: true,
            })
            .finally(() => client.close());

          expect({
            failure: migrated.ok
              ? undefined
              : { code: migrated.failure.code, dirName: migrated.failure.meta?.['dirName'] },
            appLedger: await ledgerHashes(connectionString, 'app'),
            stored: await storedContracts(connectionString),
          }).toEqual({
            failure: { code: 'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE', dirName: initial },
            appLedger: [],
            stored: [],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
