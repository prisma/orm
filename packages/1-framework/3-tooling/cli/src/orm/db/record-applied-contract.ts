import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import {
  contractSnapshotFile,
  MATCHING_DATABASES,
  type RecordedStorageContract,
  recordStorageContract,
} from '../../control-api/operations/storage-contract';
import type { AppliedStatementReport } from '../../control-api/statements/report-applied-statements';
import { andList } from '../../utils/and-list';
import { runCommandAction } from '../../utils/next-actions';

export type RecordedAppliedContract =
  | RecordedStorageContract
  | { readonly kind: 'not-written'; readonly diagnostic: Diagnostic };

/** What the run did, for the warning when its snapshot cannot be written. */
export interface AppliedRun {
  readonly command: 'db init' | 'db update';
  /** What the run did to the database, as the warning's summary opens: "Database updated". */
  readonly changed: string;
  /** The run's command again, without statements. */
  readonly rerun: string;
  /** Statements this run applied at a storage that did not change, whose answer only the snapshot records. */
  readonly answer:
    | {
        readonly applied: readonly AppliedStatementReport[];
        /** What each `--delete` deleted, as a statement names it, such as `Account`. */
        readonly deleted: readonly string[];
        /** The run's command again, with the statements it was given. */
        readonly rerun: string;
      }
    | undefined;
}

/**
 * Records the contract `db init` or `db update` applied, once the database has changed. A snapshot
 * it cannot write is a warning, as a ref it cannot write is: the database has already moved.
 */
export async function recordAppliedContract(
  args: Parameters<typeof recordStorageContract>[0],
  run: AppliedRun,
): Promise<RecordedAppliedContract> {
  try {
    const recorded = await recordStorageContract(args);
    return recorded.ok ? recorded.value : notWritten(args, recorded.failure, run);
  } catch (error) {
    if (isInvariantError(error)) throw error;
    return notWritten(args, error, run);
  }
}

function notWritten(
  { migrationsDir, hash }: { readonly migrationsDir: string; readonly hash: string },
  error: unknown,
  run: AppliedRun,
): RecordedAppliedContract {
  const reason = error instanceof Error ? error.message : String(error);
  const causeCode = Reflect.get(Object(error), 'code');
  const { answer } = run;
  const deleted = answer?.deleted ?? [];
  const deletes =
    deleted.length === 0
      ? ''
      : ` Its --delete also deletes anything the app has written since this run where ${andList(deleted.map((text) => `"${text}"`))} ${deleted.length === 1 ? 'was' : 'were'} stored, so run it before the app writes more.`;
  const why =
    answer === undefined
      ? `Could not write it: ${reason}. The next db update needs this snapshot, the copy of the contract the database was last updated to, for example to know what a --rename renames.`
      : `Could not write it: ${reason}. This run's answer (${andList(answer.applied.map(({ description }) => description))}) is therefore not recorded, and the next db update against one of ${MATCHING_DATABASES} asks again. The command below gives the same answer.${deletes}`;
  return {
    kind: 'not-written',
    diagnostic: {
      code: 'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
      severity: 'warn',
      summary: `${run.changed}, but the contract snapshot ${contractSnapshotFile(migrationsDir, hash)} was not written`,
      why,
      nextActions: [
        answer === undefined
          ? runCommandAction(
              `Once the snapshot store is writable, run ${run.command} again: it applies nothing unless the contract changed since, and writes the snapshot`,
              run.rerun,
            )
          : runCommandAction(
              `Once the snapshot store is writable, run ${run.command} again with the same statements, which records the answer`,
              answer.rerun,
            ),
      ],
      meta: {
        hash,
        reason,
        ...ifDefined('causeCode', typeof causeCode === 'string' ? causeCode : undefined),
      },
    },
  };
}
