import { afterEach, describe, expect, it } from 'vitest';
import type { MigrationStatusOutput } from '../../src/orm/output/migration';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import { removeOfflineProjects } from './fixtures/offline-project';
import {
  driverConfig,
  fakeDatabase,
  HASH_BASE,
  HASH_HEAD,
  HASH_UNKNOWN,
  harness,
  projectWithOneMigration,
  projectWithTwoMigrations,
  signaturesAt,
} from './fixtures/status-database';

afterEach(removeOfflineProjects);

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
});
