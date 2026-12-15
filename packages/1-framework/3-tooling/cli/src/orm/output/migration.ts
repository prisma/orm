import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import type {
  MigrationEntry,
  MigrationListResult,
  MigrationSpaceGraphEntry,
} from '../../commands/json/schemas';
import {
  migrationEndsOf,
  migrationOutput,
  openSet,
  operationOutput,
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

const policyValueOutput = type('string | string[]');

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
  'policyDifferences?': type({
    setting: openSet(['change', 'dataProtection.dataLoss', 'dataProtection.accessWidening']),
    declared: policyValueOutput,
    inForce: policyValueOutput,
  }).array(),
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
