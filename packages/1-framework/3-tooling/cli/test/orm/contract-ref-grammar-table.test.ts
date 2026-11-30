import type { PrismaConfig } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import { createAggregateContractSpace } from '@internal/migration-tools/aggregate';
import type { OnDiskMigrationPackage } from '@internal/migration-tools/package';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveContractRefToSnapshot } from '../../src/control-api/operations/contract-snapshot-resolution';
import {
  resolveExplicitOrigin,
  resolveFromForPlan,
  resolveToForPlan,
} from '../../src/control-api/operations/plan-resolution';
import { resolveContractRef } from '../../src/control-api/operations/ref-resolution';
import type { CliStructuredError } from '../../src/utils/cli-errors';
import { cleanupRefProjects, harness, seedRefProject } from './ref-fixtures';

/**
 * The table "Contract-reference grammar" in `docs/architecture docs/subsystems/7. Migration System.md`:
 * which reserved references each argument accepts, through the function the command resolves it with.
 */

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

type Outcome = { readonly accepted: true } | { readonly accepted: false; readonly code: string };

function outcomeOf(result: {
  readonly ok: boolean;
  readonly failure?: CliStructuredError;
}): Outcome {
  return result.ok
    ? { accepted: true }
    : { accepted: false, code: result.failure?.toEnvelope().code ?? '' };
}

async function viaRecordedContractRef(input: string): Promise<Outcome> {
  return outcomeOf(
    resolveContractRef(input, {
      graph: space().graph(),
      refs: {},
      contractHash: A,
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
    }),
  );
}

async function viaSnapshot(input: string): Promise<Outcome> {
  return outcomeOf(
    await resolveContractRefToSnapshot({
      config: {} as PrismaConfig,
      migrationsDir: '/project/migrations',
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
      refInput: input,
      argument: '--to',
      fallbackToEmitted: false,
    }),
  );
}

afterEach(cleanupRefProjects);

const ACCEPTED: Outcome = { accepted: true };
const WRONG_GRAMMAR: Outcome = { accepted: false, code: 'MIGRATION.REF_WRONG_GRAMMAR' };

const ROWS: ReadonlyArray<{
  readonly argument: string;
  readonly resolve: (input: string) => Promise<Outcome>;
  readonly '@contract': Outcome;
  readonly '@db': Outcome;
  readonly '@empty': Outcome;
}> = [
  {
    argument: 'migration status --from, --to; db migrate --to; db migrate --show --from, --to',
    resolve: viaRecordedContractRef,
    '@contract': ACCEPTED,
    '@db': ACCEPTED,
    '@empty': ACCEPTED,
  },
  {
    argument: 'migration plan --from',
    resolve: async (input) =>
      outcomeOf(
        await resolveFromForPlan({
          optionsFrom: input,
          space: space(),
          migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        }),
      ),
    '@contract': WRONG_GRAMMAR,
    '@db': WRONG_GRAMMAR,
    '@empty': ACCEPTED,
  },
  {
    argument: 'migration new --from',
    resolve: async (input) =>
      outcomeOf(
        resolveExplicitOrigin(input, {
          space: space(),
          migrationDirResolution: MIGRATION_DIR_RESOLUTION,
          invocation: undefined,
          notInGraph: () => {
            throw new Error('not reached for a reserved reference');
          },
        }),
      ),
    '@contract': WRONG_GRAMMAR,
    '@db': WRONG_GRAMMAR,
    '@empty': ACCEPTED,
  },
  {
    argument: 'migration plan --to',
    resolve: async (input) =>
      outcomeOf(
        await resolveToForPlan(input, {
          space: space(),
          migrationDirResolution: MIGRATION_DIR_RESOLUTION,
        }),
      ),
    '@contract': WRONG_GRAMMAR,
    '@db': WRONG_GRAMMAR,
    '@empty': WRONG_GRAMMAR,
  },
  {
    argument: 'migration ref set',
    resolve: async (input) => {
      const { dir } = await seedRefProject();
      const run = await harness().run(['migration', 'ref', 'set', 'staging', input, '--json'], {
        cwd: dir,
      });
      const terminal = run.json.at(-1);
      const envelope =
        terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;
      return envelope?.ok === false
        ? { accepted: false, code: envelope.error.code }
        : { accepted: true };
    },
    '@contract': WRONG_GRAMMAR,
    '@db': WRONG_GRAMMAR,
    '@empty': { accepted: false, code: 'MIGRATION.REF_SET_EMPTY_SENTINEL' },
  },
  {
    argument: 'db update --to, db sign',
    resolve: viaSnapshot,
    '@contract': WRONG_GRAMMAR,
    '@db': WRONG_GRAMMAR,
    '@empty': WRONG_GRAMMAR,
  },
];

describe('the reserved references each contract argument accepts', () => {
  it.each(
    ROWS.flatMap((row) =>
      (['@contract', '@db', '@empty'] as const).map((reference) => ({
        argument: row.argument,
        reference,
        resolve: row.resolve,
        expected: row[reference],
      })),
    ),
  )('$argument with $reference', async ({ reference, resolve, expected }) => {
    expect(await resolve(reference)).toEqual(expected);
  });
});
