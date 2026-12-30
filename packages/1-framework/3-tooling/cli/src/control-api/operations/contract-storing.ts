import type { PrismaConfig } from '@internal/config/config-types';
import {
  APP_SPACE_ID,
  type ControlFamilyInstance,
  createControlStack,
  hasContractStore,
  isStorageHashHex,
} from '@internal/framework-components/control';
import {
  contractSnapshotDir,
  type SnapshotContentVerifier,
} from '@internal/migration-tools/contract-snapshot-store';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { dirname, join } from 'pathe';
import { type CliStructuredError, errorRuntime } from '../../utils/cli-errors';
import { chooseAction, editFileAction, runCommandAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand, printedPath } from '../../utils/printed-command';
import type { UnrecordedSnapshot } from '../types';
import type { OrderedResolution } from './run-migration';
import { unrecordedSnapshotsOnPath } from './unrecorded-snapshots';

/**
 * How a run treats each migration's destination contract, settled from the `ledgerContracts` option and whether the family keeps a contract store:
 * - `none`: no contract is stored (`false`, or unset where the family keeps no store);
 * - `where-readable`: each contract the run can read is stored (unset, where the family keeps a store);
 * - `every`: every contract is stored, and a migration whose contract cannot be read stops the run (`true`).
 */
export type ContractStoring = 'none' | 'where-readable' | 'every';

/** Settles {@link ContractStoring}, refusing `true` when the family keeps no contract store. */
export function contractStoringOf(
  ledgerContracts: boolean | undefined,
  familyInstance: ControlFamilyInstance<string, unknown>,
  targetId: string,
): Result<ContractStoring, CliStructuredError> {
  if (ledgerContracts === false) return ok('none');
  if (!hasContractStore(familyInstance)) {
    return ledgerContracts === true ? notOk(errorContractStoreUnsupported(targetId)) : ok('none');
  }
  return ok(ledgerContracts === true ? 'every' : 'where-readable');
}

/** {@link contractStoringOf} for a project's config, settled without connecting to the database. */
export function contractStoringOfConfig(
  config: PrismaConfig,
): Result<ContractStoring, CliStructuredError> {
  return contractStoringOf(
    config.db?.ledgerContracts,
    config.family.create(createControlStack(config)),
    config.target.targetId,
  );
}

function errorContractStoreUnsupported(targetId: string): CliStructuredError {
  return errorRuntime(
    'MIGRATION.CONTRACT_STORE_UNSUPPORTED',
    'This target cannot store contracts in the database',
    {
      why: `The project asks for contracts to be stored in the database (\`db.ledgerContracts: true\` in prisma.config.ts), and the target "${targetId}" cannot store them. The database was not changed.`,
      nextActions: [
        editFileAction('Remove `db.ledgerContracts` from prisma.config.ts, or set it to `false`.'),
      ],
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
  /** The command line the refusal's advice repeats: paths relative to its directory, and its `--config`. */
  readonly invocation: CliInvocation;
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
            invocation: args.invocation,
            spaceId,
            dirName: edge.dirName,
            expectedPath: isStorageHashHex(edge.to)
              ? join(contractSnapshotDir(migrationsDir, edge.to), 'contract.json')
              : undefined,
            to: edge.to,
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

function actionsForContractNotStorable(
  invocation: CliInvocation,
  spaceId: string,
  unreadable: UnrecordedSnapshot | undefined,
  turnOff: string,
): readonly NextAction[] {
  const emit = cliCommand(invocation, 'contract emit');
  if (spaceId === APP_SPACE_ID) {
    return [
      chooseAction('Restore the snapshot from version control and run the command again.'),
      editFileAction(`Or ${turnOff}`),
    ];
  }
  if (unreadable === undefined) {
    return [
      runCommandAction(
        'Run this command, which writes the snapshot of each migration the installed extension ships a contract for',
        emit,
      ),
      editFileAction(`If the extension ships none for this migration, ${turnOff}`),
    ];
  }
  return [
    chooseAction('Restore the snapshot from version control'),
    runCommandAction(
      `Or delete the snapshot's folder, ${printedPath(invocation, dirname(unreadable.path))}, and run this command, which writes it again if the installed extension ships a contract for this migration`,
      emit,
    ),
    chooseAction('Then run the command that gave this error again.'),
    editFileAction(`Or ${turnOff}`),
  ];
}

function errorContractNotStorable(args: {
  readonly invocation: CliInvocation;
  readonly spaceId: string;
  readonly dirName: string;
  readonly expectedPath: string | undefined;
  readonly to: string;
  readonly unreadable: UnrecordedSnapshot | undefined;
}): CliStructuredError {
  const { invocation, spaceId, dirName, expectedPath, to, unreadable } = args;
  const snapshot =
    expectedPath === undefined
      ? `the contract it ends at, "${to}", is not a storage hash, so no snapshot can hold it`
      : unreadable === undefined
        ? `its contract snapshot, ${printedPath(invocation, expectedPath)}, is missing`
        : `its contract snapshot cannot be read: ${unreadable.reason}`;
  const extension =
    expectedPath === undefined || spaceId === APP_SPACE_ID
      ? ''
      : ` The migration belongs to the extension "${spaceId}".`;
  const turnOff =
    'run the command once with `db.ledgerContracts` set to `false` in prisma.config.ts, then put the setting back. The migration is then applied without storing its contract, unless an earlier migration stored the same one; without it, Prisma Studio and the Console cannot show its schema, nor what the next migration changes.';
  return errorRuntime(
    'MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE',
    "A migration's contract cannot be stored",
    {
      why: `The project asks for each migration's contract to be stored in the database (\`db.ledgerContracts: true\` in prisma.config.ts), and the contract of the migration "${dirName}" cannot be stored, because ${snapshot}. None of the project's migrations was applied.${extension}`,
      nextActions:
        expectedPath === undefined
          ? [editFileAction(`To apply it, ${turnOff}`)]
          : actionsForContractNotStorable(invocation, spaceId, unreadable, turnOff),
      meta: {
        spaceId,
        dirName,
        ...ifDefined('path', unreadable?.path ?? expectedPath),
        ...(unreadable === undefined ? {} : { reason: unreadable.reason }),
      },
    },
  );
}
