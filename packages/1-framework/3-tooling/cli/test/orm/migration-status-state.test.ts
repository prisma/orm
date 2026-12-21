import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import type { MigrationStatusOutput } from '../../src/orm/output/migration';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  dataOp,
  type OfflineProject,
  removeOfflineProjects,
  seedMigrationPackage,
} from './fixtures/offline-project';
import {
  addAllExternalSpace,
  driverConfig,
  EXTERNAL_SPACE,
  fakeDatabase,
  HASH_BASE,
  HASH_HEAD,
  HASH_UNKNOWN,
  harness,
  projectWithOneMigration,
  projectWithTwoMigrations,
  signaturesAt,
  signaturesWithExternalAtHead,
  withAllExternalExtension,
} from './fixtures/status-database';

afterEach(removeOfflineProjects);

/** Adds a data-only migration at HASH_HEAD that provides `backfill`, and a `prod` ref at HASH_HEAD that requires it. */
async function requireBackfillAtHead(project: OfflineProject): Promise<void> {
  await seedMigrationPackage({
    appMigrationsDir: project.appMigrationsDir,
    dirName: '20260103T0000_backfill',
    from: HASH_HEAD,
    to: HASH_HEAD,
    ops: [dataOp('backfill')],
  });
  await writeRef(join(project.appMigrationsDir, 'refs'), 'prod', {
    hash: HASH_HEAD,
    invariants: ['backfill'],
  });
}

async function spaceOf(
  spaceId: string,
  config: Record<string, unknown>,
  args: readonly string[],
  cwd: string,
) {
  const run = await harness(config).run(['migration', 'status', ...args, '--json'], { cwd });
  const result = resultMatchingOutputSchema(
    'migration status',
    run.envelope,
  ) as MigrationStatusOutput;
  const space = result.spaces.find((entry) => entry.spaceId === spaceId);
  return {
    origin: space?.origin,
    state: space?.state,
    currentContract: space?.currentContract,
  };
}

describe('migration status origin and state', () => {
  it('is signed and up to date when the signature is the target', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    expect(await spaceOf('app', driverConfig(project, db), [], project.dir)).toEqual({
      origin: 'signed',
      state: 'up-to-date',
      currentContract: HASH_HEAD,
    });
  });

  it('is signed and pending when migrations lead from the signature to the target', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_BASE) });

    expect(await spaceOf('app', driverConfig(project, db), [], project.dir)).toEqual({
      origin: 'signed',
      state: 'pending',
      currentContract: HASH_BASE,
    });
  });

  it('is unsigned and pending, with no currentContract, when the database holds no signature and migrations lead from the empty contract', async () => {
    const project = await projectWithOneMigration();

    expect(await spaceOf('app', driverConfig(project), [], project.dir)).toEqual({
      origin: 'unsigned',
      state: 'pending',
      currentContract: undefined,
    });
  });

  it('has no path when the signature names a contract no migration reaches', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_UNKNOWN) });

    expect(await spaceOf('app', driverConfig(project, db), [], project.dir)).toEqual({
      origin: 'signature-not-in-graph',
      state: 'no-path',
      currentContract: HASH_UNKNOWN,
    });
  });

  it('is pending, not data-changes-pending, when the database is behind the ref and also lacks a data change it requires', async () => {
    const project = await projectWithTwoMigrations();
    await requireBackfillAtHead(project);
    const db = fakeDatabase({ signatures: signaturesAt(HASH_BASE) });

    expect(await spaceOf('app', driverConfig(project, db), ['--to', 'prod'], project.dir)).toEqual({
      origin: 'signed',
      state: 'pending',
      currentContract: HASH_BASE,
    });
  });

  it('keeps an extension space at its head up to date while the application space has data changes pending', async () => {
    const project = await projectWithOneMigration();
    await requireBackfillAtHead(project);
    await addAllExternalSpace(project);
    const config = withAllExternalExtension(
      driverConfig(project, fakeDatabase({ signatures: signaturesWithExternalAtHead(HASH_HEAD) })),
    );

    expect({
      app: (await spaceOf('app', config, ['--to', 'prod'], project.dir)).state,
      extension: (await spaceOf(EXTERNAL_SPACE, config, ['--to', 'prod'], project.dir)).state,
    }).toEqual({ app: 'data-changes-pending', extension: 'up-to-date' });
  });
});
