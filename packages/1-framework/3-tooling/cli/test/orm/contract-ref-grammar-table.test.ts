import type { PrismaConfig } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import type { OnDiskMigrationPackage } from '@internal/migration-tools/migration-reading';
import { isLiveSignatureRef } from '@internal/migration-tools/ref-resolution';
import { createAggregateContractSpace } from '@internal/migration-tools/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveContractRefToSnapshot } from '../../src/control-api/operations/contract-snapshot-resolution';
import {
  resolveFromForPlan,
  resolveToForPlan,
} from '../../src/control-api/operations/plan-resolution';
import {
  liveSignatureUse,
  resolveContractRef,
} from '../../src/control-api/operations/ref-resolution';
import type { CliStructuredError } from '../../src/utils/cli-errors';
import { harness as offlineHarness } from './fixtures/migration-plan-project';
import {
  createOfflineProject,
  removeOfflineProjects,
  resetRenderContractDtsMock,
  seedMigrationPackage,
} from './fixtures/offline-project';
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

type Outcome =
  | { readonly accepted: true }
  | { readonly accepted: "from the database's contract signature" }
  | { readonly accepted: false; readonly code: string };

function outcomeOf(result: {
  readonly ok: boolean;
  readonly failure?: CliStructuredError;
}): Outcome {
  return result.ok
    ? { accepted: true }
    : { accepted: false, code: result.failure?.toEnvelope().code ?? '' };
}

function viaContractRef(input: string): Outcome {
  return outcomeOf(
    resolveContractRef(input, {
      graph: space().graph(),
      refs: {},
      contractHash: A,
      migrationDirResolution: MIGRATION_DIR_RESOLUTION,
    }),
  );
}

/** `migration status`, `db migrate` and `db migrate --show` read `@db` from the database instead of resolving it, which needs a connection this test does not open. */
function viaLiveSignatureOr(isLive: (input: string) => boolean) {
  return async (input: string): Promise<Outcome> =>
    isLive(input) ? { accepted: "from the database's contract signature" } : viaContractRef(input);
}

async function viaMigrationNew(input: string, withMigrations: boolean): Promise<Outcome> {
  const project = await createOfflineProject({ storageHash: 'b'.repeat(64) });
  if (withMigrations) {
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_init',
      from: null,
      to: A,
    });
  }
  const run = await offlineHarness(project).run(['migration', 'new', '--from', input, '--json'], {
    cwd: project.dir,
  });
  return envelopeOutcome(run.json.at(-1));
}

function envelopeOutcome(
  terminal: { readonly kind: string; readonly envelope?: unknown } | undefined,
): Outcome {
  const envelope =
    terminal !== undefined && terminal.kind === 'result'
      ? (terminal.envelope as { ok: boolean; error?: { code: string } })
      : undefined;
  if (envelope === undefined) {
    throw new Error('The run ended with no result envelope');
  }
  return envelope.ok ? { accepted: true } : { accepted: false, code: envelope.error?.code ?? '' };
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

beforeEach(resetRenderContractDtsMock);
afterEach(cleanupRefProjects);
afterEach(removeOfflineProjects);

const ACCEPTED: Outcome = { accepted: true };
const WRONG_GRAMMAR: Outcome = { accepted: false, code: 'MIGRATION.REF_WRONG_GRAMMAR' };
const LIVE: Outcome = { accepted: "from the database's contract signature" };

const ROWS: ReadonlyArray<{
  readonly argument: string;
  readonly resolve: (input: string) => Promise<Outcome>;
  readonly '@contract': Outcome;
  readonly '@db': Outcome;
  readonly '@empty': Outcome;
}> = [
  {
    argument: 'migration status --from, db migrate --show --from',
    resolve: viaLiveSignatureOr(
      (input) => liveSignatureUse({ from: input, to: undefined }).liveOrigin,
    ),
    '@contract': ACCEPTED,
    '@db': LIVE,
    '@empty': ACCEPTED,
  },
  {
    argument: 'migration status --to, db migrate --show --to',
    resolve: viaLiveSignatureOr(
      (input) => liveSignatureUse({ from: '@empty', to: input }).liveTarget,
    ),
    '@contract': ACCEPTED,
    '@db': LIVE,
    '@empty': ACCEPTED,
  },
  {
    argument: 'db migrate --to',
    resolve: viaLiveSignatureOr(isLiveSignatureRef),
    '@contract': ACCEPTED,
    '@db': LIVE,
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
    argument: 'migration new --from, with migrations',
    resolve: (input) => viaMigrationNew(input, true),
    '@contract': WRONG_GRAMMAR,
    '@db': WRONG_GRAMMAR,
    '@empty': ACCEPTED,
  },
  {
    argument: 'migration new --from, with no migrations',
    resolve: (input) => viaMigrationNew(input, false),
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
      return envelopeOutcome(run.json.at(-1));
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
  )('$argument with $reference: $expected.accepted', async ({ reference, resolve, expected }) => {
    expect(await resolve(reference)).toEqual(expected);
  });
});
