import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import type {
  MigrationEntry,
  MigrationListResult,
  MigrationSpaceGraphEntry,
} from '../../commands/json/schemas';
import type { MigrationPlanResult } from '../../control-api/operations/migration-plan';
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

export const SPACE_STATES = [
  'up-to-date',
  'pending',
  'no-path',
  'unsigned',
  'unknown',
  'signature-not-in-graph',
] as const;
export type SpaceState = (typeof SPACE_STATES)[number];

const statusMigrationOutput = listedMigrationOutput.and({
  'status?': type
    .enumerated('applied', 'pending')
    .describe('Absent when the migration is on neither side of the path'),
});

export const migrationStatusOutput = type({
  spaces: type({
    spaceId: 'string',
    state: type
      .enumerated(...SPACE_STATES)
      .describe(
        'Where the space stands. `unsigned`: the database holds no signature for it; `unknown`: no database was read and no --from given. `currentContract` is absent in exactly these two states',
      ),
    'currentContract?': 'string',
    targetContract: 'string',
    migrations: statusMigrationOutput.array(),
  }).array(),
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
  emittedExtensionDirs: type({ spaceId: 'string', dirName: 'string' }).array(),
  operations: operationOutput.array(),
  'baselineOperations?': operationOutput.array(),
  'preview?': previewOutput,
  'pendingPlaceholders?': 'boolean',
  'placeholderPaths?': type('string[]').describe(
    'The migration directories with unfilled placeholder slots, relative to the working directory',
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
    emittedExtensionDirs: result.emittedExtensionDirs.map(({ spaceId, dirName }) => ({
      spaceId,
      dirName,
    })),
    operations: result.operations.map(operationOf),
    ...ifDefined('baselineOperations', result.baselineOperations?.map(operationOf)),
    ...ifDefined('preview', result.preview === undefined ? undefined : previewOf(result.preview)),
    ...ifDefined('pendingPlaceholders', result.pendingPlaceholders),
    ...ifDefined(
      'placeholderPaths',
      result.placeholderDirs === undefined ? undefined : [...result.placeholderDirs],
    ),
    ...ifDefined('fromDefaulted', result.fromDefaulted),
    appliedStatements: result.appliedStatements.map(appliedStatementOf),
    temporaryValues: result.temporaryValues.map(temporaryValueOf),
    changedStorageEntities: result.changedStorageEntities.map(changedStorageEntityOf),
  };
}
