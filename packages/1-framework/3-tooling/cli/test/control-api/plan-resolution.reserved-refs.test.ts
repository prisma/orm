import type { Contract } from '@internal/contract/types';
import { createAggregateContractSpace } from '@internal/migration-tools/aggregate';
import type { OnDiskMigrationPackage } from '@internal/migration-tools/package';
import { describe, expect, it } from 'vitest';
import {
  resolveFromForPlan,
  resolveToForPlan,
} from '../../src/control-api/operations/plan-resolution';

const A = 'a'.repeat(64);
const MIGRATION_DIR_RESOLUTION = { cwd: '/project', spaceMigrationsDir: '/project/migrations/app' };

function space() {
  const pkg: OnDiskMigrationPackage = {
    dirName: '20260101T0000_init',
    dirPath: '/project/migrations/app/20260101T0000_init',
    metadata: {
      from: null,
      to: A,
      migrationHash: `mig-${'0'.repeat(60)}`,
      createdAt: '2026-03-01T09:00:00.000Z',
      providedInvariants: [],
    },
    ops: [],
  };
  return createAggregateContractSpace({
    spaceId: 'app',
    packages: [pkg],
    refs: {},
    headRef: null,
    refsDir: '/project/migrations/app/refs',
    migrationsDir: '/project/migrations',
    resolveContract: () => ({ storage: { storageHash: A } }) as Contract,
    deserializeContract: (json) => json as Contract,
  });
}

describe('migration plan with the reserved references @contract and @db', () => {
  it.each(['@contract', '@db'])('refuses --to %s as a reserved reference', async (input) => {
    const resolved = await resolveToForPlan(input, {
      space: space(),
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
    });
    expect(resolved).toMatchObject({ ok: false });
    expect(!resolved.ok && resolved.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.REF_WRONG_GRAMMAR',
      why: `"${input}" is a reserved reference; --to takes a contract recorded in the migrations directory (hash, prefix, ref name, migration directory name or path, or <dir>^)`,
      meta: { input, expectedGrammar: 'contract' },
    });
  });

  it.each(['@contract', '@db'])('refuses --from %s as a reserved reference', async (input) => {
    const resolved = await resolveFromForPlan({
      optionsFrom: input,
      space: space(),
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
    });
    expect(resolved).toMatchObject({ ok: false });
    expect(!resolved.ok && resolved.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.REF_WRONG_GRAMMAR',
      why: `"${input}" is a reserved reference; --from takes a contract recorded in the migrations directory (hash, prefix, ref name, migration directory name or path, <dir>^, or @empty)`,
      meta: { input, expectedGrammar: 'contract' },
    });
  });
});
