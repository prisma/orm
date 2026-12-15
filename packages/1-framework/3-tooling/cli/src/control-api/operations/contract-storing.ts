import {
  APP_SPACE_ID,
  type ControlFamilyInstance,
  hasContractStore,
} from '@internal/framework-components/control';
import type { SnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { notOk, ok, type Result } from '@internal/utils/result';
import { type CliStructuredError, errorRuntime } from '../../utils/cli-errors';
import type { UnrecordedSnapshot } from '../types';
import type { OrderedResolution } from './run-migration';
import { unrecordedSnapshotsOnPath } from './unrecorded-snapshots';

/**
 * How a run treats each migration's destination contract, settled from the `storeContracts` option and whether the family keeps a contract store:
 * - `none`: no contract is stored (`false`, or unset where the family keeps no store);
 * - `where-readable`: each contract the run can read is stored (unset, where the family keeps a store);
 * - `every`: every contract is stored, and a migration whose contract cannot be read stops the run (`true`).
 */
export type ContractStoring = 'none' | 'where-readable' | 'every';

/** Settles {@link ContractStoring}, refusing `true` when the family keeps no contract store. */
export function contractStoringOf(
  storeContracts: boolean | undefined,
  familyInstance: ControlFamilyInstance<string, unknown>,
  targetId: string,
): Result<ContractStoring, CliStructuredError> {
  if (storeContracts === false) return ok('none');
  if (!hasContractStore(familyInstance)) {
    return storeContracts === true ? notOk(errorContractStoreUnsupported(targetId)) : ok('none');
  }
  return ok(storeContracts === true ? 'every' : 'where-readable');
}

function errorContractStoreUnsupported(targetId: string): CliStructuredError {
  return errorRuntime(
    'MIGRATION.CONTRACT_STORE_UNSUPPORTED',
    'This database cannot store contracts',
    {
      why: `The project asks for each migration's contract to be stored in the database (\`db.storeContracts: true\` in prisma.config.ts), and the target "${targetId}" cannot store contracts. The database was not changed.`,
      fix: 'Remove `db.storeContracts` from prisma.config.ts, or set it to `false`.',
      meta: { targetId },
    },
  );
}

/**
 * Before a run applies anything: under `where-readable`, hands `listener` each migration whose contract snapshot is present but unreadable; under `every`, refuses the first migration on the path that carries no contract, whose snapshot is missing or unreadable.
 */
export async function checkContractsToStore(args: {
  readonly storing: ContractStoring;
  readonly resolutions: readonly OrderedResolution[];
  readonly migrationsDir: string;
  readonly verifySnapshotContent: SnapshotContentVerifier | undefined;
  readonly onUnrecordedSnapshot: ((unrecorded: UnrecordedSnapshot) => void) | undefined;
}): Promise<Result<void, CliStructuredError>> {
  const { storing, resolutions, migrationsDir, verifySnapshotContent, onUnrecordedSnapshot } = args;
  if (storing === 'none') return ok(undefined);
  if (storing === 'every') {
    const unreadable = await unrecordedSnapshotsOnPath(
      resolutions,
      migrationsDir,
      verifySnapshotContent,
    );
    for (const { spaceId, entry } of resolutions) {
      for (const edge of entry.migrationEdges) {
        if (edge.destinationContractJson !== undefined) continue;
        return notOk(
          errorContractNotStorable({
            spaceId,
            dirName: edge.dirName,
            unreadable: unreadable.find(
              (snapshot) => snapshot.spaceId === spaceId && snapshot.dirName === edge.dirName,
            ),
          }),
        );
      }
    }
    return ok(undefined);
  }
  if (onUnrecordedSnapshot === undefined) return ok(undefined);
  for (const unrecorded of await unrecordedSnapshotsOnPath(
    resolutions,
    migrationsDir,
    verifySnapshotContent,
  )) {
    onUnrecordedSnapshot(unrecorded);
  }
  return ok(undefined);
}

function errorContractNotStorable(args: {
  readonly spaceId: string;
  readonly dirName: string;
  readonly unreadable: UnrecordedSnapshot | undefined;
}): CliStructuredError {
  const { spaceId, dirName, unreadable } = args;
  const snapshot =
    unreadable === undefined
      ? 'its contract snapshot is missing'
      : `its contract snapshot at "${unreadable.path}" cannot be read: ${unreadable.reason}`;
  const turnOff =
    'set `db.storeContracts` to `false` in prisma.config.ts, or remove it, for this run: the migration is then applied without its contract.';
  return errorRuntime(
    'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
    "A migration's contract cannot be stored",
    {
      why: `The project asks for each migration's contract to be stored in the database (\`db.storeContracts: true\` in prisma.config.ts), and the migration "${dirName}" cannot be stored, because ${snapshot}. None of the project's migrations was applied.`,
      fix:
        spaceId !== APP_SPACE_ID && unreadable === undefined
          ? `The migration belongs to the extension "${spaceId}", whose package provides no snapshot for it. To apply it, ${turnOff}`
          : `Restore the snapshot from version control. Or ${turnOff}`,
      meta: {
        spaceId,
        dirName,
        ...(unreadable === undefined ? {} : { path: unreadable.path, reason: unreadable.reason }),
      },
    },
  );
}
