import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import type {
  MigrationEntry,
  MigrationListResult,
  MigrationSpaceGraphEntry,
} from '../../commands/json/schemas';
import type { MigrationPlanResult } from '../../control-api/operations/migration-plan';
import type { statusForMigrationHash } from '../../control-api/operations/migration-status-overlay';
import {
  appliedStatementOf,
  appliedStatementOutput,
  changedStorageEntityOf,
  changedStorageEntityOutput,
  previewOf,
  temporaryValueOf,
  temporaryValueOutput,
} from './db';
import {
  databasePoliciesOutput,
  everyValueOf,
  migrationEndsOf,
  migrationOutput,
  operationOf,
  operationOutput,
  policyDifferenceOutput,
  previewOutput,
} from './shapes';

/** A migration on disk: its ends, when it was planned, the invariants it provides and how many operations it holds. */
export const plannedMigrationOutput = migrationOutput.and({
  createdAt: 'string',
  providedInvariants: 'string[]',
  operationCount: 'number',
});
export type PlannedMigrationOutput = typeof plannedMigrationOutput.infer;

/** A migration on disk with the names of the refs that point at the contract it ends at. */
const listedMigrationOutput = plannedMigrationOutput.and({ refs: 'string[]' });

export const migrationListOutput = type({
  spaces: type({ spaceId: 'string', migrations: listedMigrationOutput.array() }).array(),
});
export type MigrationListOutput = typeof migrationListOutput.infer;

export const migrationGraphOutput = type({
  spaces: type({
    spaceId: 'string',
    contracts: type({ storageHash: 'string', refs: 'string[]' }).array(),
    migrations: migrationOutput.array(),
  }).array(),
  'dot?': type('string').describe('The application graph as a Graphviz DOT document, under --dot'),
});
export type MigrationGraphOutput = typeof migrationGraphOutput.infer;

export const migrationLogOutput = type({
  records: migrationOutput
    .and({ spaceId: 'string', appliedAt: 'string', operationCount: 'number' })
    .array(),
});
export type MigrationLogOutput = typeof migrationLogOutput.infer;

export const migrationShowOutput = type({
  migration: migrationOutput.and({
    spaceId: 'string',
    createdAt: 'string',
    operations: operationOutput.array(),
    preview: previewOutput,
  }),
});
export type MigrationShowOutput = typeof migrationShowOutput.infer;

const MIGRATION_STATUSES = everyValueOf<NonNullable<ReturnType<typeof statusForMigrationHash>>>()([
  'applied',
  'pending',
]);

export const SPACE_STATES = ['up-to-date', 'pending', 'no-path'] as const;
export type SpaceState = (typeof SPACE_STATES)[number];

export const STATUS_ORIGINS = ['signed', 'unsigned', 'signature-not-in-graph'] as const;
export type StatusOriginKind = (typeof STATUS_ORIGINS)[number];

const statusMigrationOutput = listedMigrationOutput.and({
  'status?': type
    .enumerated(...MIGRATION_STATUSES)
    .describe(
      '`pending`: `db migrate` would run this migration on its path to `targetContract`, even if the ledger records it as applied (the human output marks that case `pending, runs again`). `applied`: the ledger records this migration, and `db migrate` would not run it. Absent when neither applies',
    ),
});

export const migrationStatusOutput = type({
  spaces: type({
    spaceId: 'string',
    origin: type
      .enumerated(...STATUS_ORIGINS)
      .describe(
        "Where the status starts. `signed`: the database's contract signature, which the migration graph holds; `unsigned`: the database holds no signature for the space, so the status starts from the empty contract; `signature-not-in-graph`: the database's signature names a contract no migration reaches. `currentContract` is absent when it is `unsigned`",
      ),
    state: type
      .enumerated(...SPACE_STATES)
      .describe(
        "Where the space stands against `targetContract`. `pending`: `db migrate` would run migrations, marked in `migrations[].status`. They include any data-only migration that provides a data change the target requires and the database's contract signature does not record. `no-path`: no migrations lead from where the space starts to the target. That is always so when `origin` is `signature-not-in-graph`",
      ),
    'currentContract?': 'string',
    targetContract: 'string',
    migrations: statusMigrationOutput.array(),
  }).array(),
  'policies?': databasePoliciesOutput.describe(
    "The database's change policy and data protection policy. A setting the database does not record is shown at its default. Absent when the read of the policies failed, which `policiesUnreadable` then says, or when they are not valid, which a `CONTRACT.DATABASE_POLICIES_CORRUPT` diagnostic reports",
  ),
  'policiesUnreadable?': type({
    code: type('string').describe(
      'The code of the error the read of the policies failed with. An open set: a later release may add values. Known values: CONTRACT.DATABASE_POLICIES_READ_FAILED, for a role that may not read them, CLI.UNEXPECTED, and any DRIVER.* code',
    ),
    databaseConfigLocation: type('string').describe(
      'Where the database keeps its policies, as a phrase for a person to read: the one the error messages about the policies use, which names the kind of object and its name. It is not an identifier',
    ),
  }).describe(
    'Present when the database was read but the read of its policies failed. It is not a warning; a finding reports the failure only when the status needs the policies',
  ),
  'policyDifferences?': policyDifferenceOutput.array(),
});
export type MigrationStatusOutput = typeof migrationStatusOutput.infer;

export const migrationCheckOutput = type({ outcome: type.enumerated('passed', 'failed') });
export type MigrationCheckOutput = typeof migrationCheckOutput.infer;

export function plannedMigrationOf(entry: MigrationEntry): PlannedMigrationOutput {
  return {
    ...migrationEndsOf({
      dirName: entry.name,
      migrationHash: entry.hash,
      from: entry.fromContract,
      to: entry.toContract,
    }),
    createdAt: entry.createdAt,
    providedInvariants: [...entry.providedInvariants],
    operationCount: entry.operationCount,
  };
}

export function migrationListOutputOf(list: MigrationListResult): MigrationListOutput {
  return {
    spaces: list.spaces.map((space) => ({
      spaceId: space.space,
      migrations: space.migrations.map((entry) => ({
        ...plannedMigrationOf(entry),
        refs: [...entry.refs],
      })),
    })),
  };
}

export function migrationGraphOutputOf(
  spaces: readonly MigrationSpaceGraphEntry[],
  dot: string | undefined,
): MigrationGraphOutput {
  return {
    spaces: spaces.map((space) => ({
      spaceId: space.space,
      contracts: space.contracts.map((contract) => ({
        storageHash: contract.hash,
        refs: [...contract.refs],
      })),
      migrations: space.migrations.map((migration) =>
        migrationEndsOf({
          dirName: migration.name,
          migrationHash: migration.hash,
          from: migration.fromContract,
          to: migration.toContract,
        }),
      ),
    })),
    ...ifDefined('dot', dot),
  };
}

export const migrationPlanOutput = type({
  noOp: type('boolean').describe(
    'True when the destination equals the origin, so nothing was written',
  ),
  'from?': type('string').describe('The storage hash the plan starts from; absent for a baseline'),
  to: 'string',
  'path?': type('string').describe(
    'The migration directory written, relative to the working directory',
  ),
  'baselinePath?': type('string').describe(
    'The baseline migration directory written, relative to the working directory',
  ),
  emittedExtensionMigrations: type({ spaceId: 'string', dirName: 'string' })
    .array()
    .describe("The extension spaces' migrations this plan wrote beside the application's"),
  'removedSpaceFolders?': type({ spaceId: 'string', path: 'string' })
    .array()
    .describe(
      'Pinned folders under the migrations directory that the plan removed, because no configured extension has their space any more',
    ),
  operations: operationOutput.array(),
  'baselineOperations?': operationOutput.array(),
  'preview?': previewOutput,
  'placeholderPaths?': type('string[]').describe(
    'The migration directories with unfilled placeholder slots, relative to the working directory',
  ),
  'dbRefOutsideGraph?': type('true').describe(
    'Present when the db ref points at a contract no migration, this plan included, ends at',
  ),
  'fromDefaulted?': type('boolean').describe(
    'True when no --from was given and no db ref existed, so the plan starts from the empty contract',
  ),
  appliedStatements: appliedStatementOutput.array(),
  temporaryValues: temporaryValueOutput.array(),
  changedStorageEntities: changedStorageEntityOutput.array(),
});
export type MigrationPlanOutput = typeof migrationPlanOutput.infer;

export const migrationNewOutput = type({
  path: type('string').describe(
    'The migration directory written, relative to the working directory',
  ),
  'from?': type('string').describe(
    'The storage hash the migration starts from; absent for a baseline',
  ),
  to: 'string',
});
export type MigrationNewOutput = typeof migrationNewOutput.infer;

export function migrationPlanOutputOf(result: MigrationPlanResult): MigrationPlanOutput {
  return {
    noOp: result.noOp,
    ...ifDefined('from', result.from ?? undefined),
    to: result.to,
    ...ifDefined('path', result.dir),
    ...ifDefined('baselinePath', result.baselineDir),
    emittedExtensionMigrations: result.emittedExtensionDirs.map(({ spaceId, dirName }) => ({
      spaceId,
      dirName,
    })),
    operations: result.operations.map(operationOf),
    ...ifDefined('baselineOperations', result.baselineOperations?.map(operationOf)),
    ...ifDefined('preview', result.preview === undefined ? undefined : previewOf(result.preview)),
    ...ifDefined(
      'placeholderPaths',
      result.placeholderDirs === undefined ? undefined : [...result.placeholderDirs],
    ),
    ...ifDefined('dbRefOutsideGraph', result.dbRefOutsideGraph),
    ...ifDefined('fromDefaulted', result.fromDefaulted),
    appliedStatements: result.appliedStatements.map(appliedStatementOf),
    temporaryValues: result.temporaryValues.map(temporaryValueOf),
    changedStorageEntities: result.changedStorageEntities.map(changedStorageEntityOf),
  };
}
