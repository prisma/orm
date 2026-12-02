import { asNamespaceId } from '@internal/contract/types';
import {
  type MigrationSubjectJson,
  migrationSubjectKey,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import {
  contractSnapshotFile,
  MATCHING_DATABASES,
  type RecordedStorageContract,
  recordStorageContract,
} from '../../control-api/operations/storage-contract';
import type { AppliedStatementReport } from '../../control-api/statements/report-applied-statements';
import type { DeletedSubject } from '../../control-api/types';
import { andList } from '../../utils/and-list';
import { runCommandAction } from '../../utils/next-actions';
import { deletedDataText, deletesWrittenSince } from './deleted-data';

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
        /** What each `--delete` deleted. */
        readonly deleted: readonly DeletedSubject[];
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
  const deletes = deletesWrittenSince(answer?.deleted ?? []);
  const why =
    answer === undefined
      ? `Could not write it: ${reason}. The next db update needs the contract snapshot of this run's contract, for example to know what a --rename renames.`
      : `Could not write it: ${reason}. This run's ${answer.applied.length === 1 ? 'answer' : 'answers'} (${andList(answer.applied.map((applied) => answerText(applied, answer.deleted)))}) ${answer.applied.length === 1 ? 'is' : 'are'} therefore not recorded, and the next db update against one of ${MATCHING_DATABASES} asks again. The command below gives the same ${answer.applied.length === 1 ? 'answer' : 'answers'}.${deletes === undefined ? '' : ` ${deletes}`}`;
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

/** An applied statement as the warning quotes it: a `--delete` names what it deleted, as every message about that answer does. */
function answerText(applied: AppliedStatementReport, deleted: readonly DeletedSubject[]): string {
  if (applied.verb !== 'delete' || !('subject' in applied.statement)) return applied.description;
  const key = subjectKey(applied.statement.subject);
  const match = deleted.find(({ subject }) => subjectKey(subject) === key);
  return match === undefined ? applied.description : `delete ${deletedDataText(match)}`;
}

/** The key `migrationSubjectKey` gives the subject a JSON subject writes, whose unbound namespace is left out. */
function subjectKey(subject: MigrationSubjectJson): string {
  const unbound = asNamespaceId(UNBOUND_NAMESPACE_ID);
  switch (subject.kind) {
    case 'model':
      return migrationSubjectKey({ ...subject, namespaceId: subject.namespaceId ?? unbound });
    case 'field':
      return migrationSubjectKey({ ...subject, namespaceId: subject.namespaceId ?? unbound });
    case 'enumValue':
      return migrationSubjectKey({ ...subject, namespaceId: subject.namespaceId ?? unbound });
    case 'valueObjectField':
      return migrationSubjectKey({ ...subject, namespaceId: subject.namespaceId ?? unbound });
    case 'storage':
      return migrationSubjectKey(subject);
    default: {
      const later: FutureCase = subject.kind;
      throw new InvariantError(`db update applied a statement of the subject kind "${later}".`);
    }
  }
}
