import { ifDefined } from '@internal/utils/defined';
import type { CopyCounts, SentCopy } from './mongo-apply-progress';
import type { MovePendingRemoval, UnionCopy } from './mongo-out-copy-reruns';
import { joinedList } from './mongo-plan-text';

/** How a copy that the runner sent ended, as far as the runner learned it. */
export type CopyOutcome =
  /** No answer came: it may still be running. */
  | 'noAnswer'
  /** The primary ran it to its end, and its replication is not confirmed. */
  | 'finishedOnPrimary'
  /** The server answered a `$merge` with a write-concern error, which does not show whether the copy ran to its end. */
  | 'writeConcernFailed'
  /** The server answered that it finished; something after it failed. */
  | 'finished';

/** What the runner knows about a copy that the next run may repeat. */
export interface UnrepeatableCopy {
  readonly operationId: string;
  readonly sentCopy: SentCopy;
  readonly outcome: CopyOutcome;
  /** Set only for a move into a time-series collection: a copy whose source later operations empty. */
  readonly move:
    | {
        readonly copy: UnionCopy;
        readonly counts: CopyCounts | undefined;
        /** The operations that empty the source, none of which has run. */
        readonly removals: readonly string[];
      }
    | undefined;
  /** Whether the next run skips the operation if its check then shows that it ran. */
  readonly nextRunChecks: boolean;
}

/** Which of the operations that ran before the stop the next run repeats. */
export interface NextRunRepeats {
  /** Those without a check, except the moves that the error reports with `movesPendingRemovalReport`. */
  readonly withoutCheck: readonly string[];
  /** Whether some ran and checks were off, so that a run like this one repeats all of them. */
  readonly all: boolean;
}

export interface CopyReport {
  /** The start of the error's message; where the steps are and the message of the original error follow it. */
  readonly summary: string;
  readonly why: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

export const STEPS_REFERENCE =
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN';

const SUMMARIES: Readonly<Record<CopyOutcome, string>> = {
  noAnswer: 'was interrupted, and its copy may have finished or may still be running',
  finishedOnPrimary:
    'finished its copy on the primary, but MongoDB could not confirm that it was replicated',
  writeConcernFailed:
    'may have finished its copy, but MongoDB could not confirm that it was replicated',
  finished: 'failed after its copy finished',
};

const CONDITIONS: Readonly<Record<CopyOutcome, string>> = {
  noAnswer: 'If the copy finished, or still finishes, the',
  finishedOnPrimary: 'Unless a failover undoes the copy, the',
  writeConcernFailed: 'If the copy finished, the',
  finished: 'The',
};

function documentsText(count: number): string {
  return count === 1 ? '1 document' : `${count} documents`;
}

function countsText(copy: UnionCopy, counts: CopyCounts | undefined): string {
  return counts === undefined
    ? 'The runner could not count the documents of the two collections exactly before the copy.'
    : `Just before the copy started, the runner counted ${documentsText(counts.target)} in collection ${copy.into}, and ${counts.selected} in collection ${copy.source} that the copy selects.`;
}

function removalsText(
  copy: UnionCopy,
  ids: readonly string[],
  state: 'notRun' | 'mayNotHaveFinished',
): string {
  const one = ids.length === 1;
  const what =
    copy.filters.length === 0
      ? `which drops collection ${copy.source},`
      : `which ${one ? 'deletes' : 'delete'} the copied documents from collection ${copy.source},`;
  const not =
    state === 'mayNotHaveFinished' ? 'may not have finished' : `${one ? 'has' : 'have'} not run`;
  return `Operation${one ? '' : 's'} ${joinedList(ids)}, ${what} ${not}.`;
}

function earlierText({ withoutCheck, all }: NextRunRepeats): readonly string[] {
  if (all) {
    return [
      'With checks turned off, as in this run, the next run repeats every operation that ran before.',
    ];
  }
  if (withoutCheck.length === 0) return [];
  return [
    withoutCheck.length === 1
      ? `The next run repeats operation ${withoutCheck[0]}, which ran before and has no check.`
      : `The next run repeats operations ${joinedList(withoutCheck)}, which ran before and have no check.`,
  ];
}

function earlierMeta({ withoutCheck }: NextRunRepeats): Readonly<Record<string, unknown>> {
  return withoutCheck.length === 0 ? {} : { earlierOperationsWithoutCheck: withoutCheck };
}

function countsMeta(counts: CopyCounts | undefined): Readonly<Record<string, unknown>> {
  return ifDefined(
    'countsBeforeCopy',
    counts === undefined ? undefined : { inTarget: counts.target, selected: counts.selected },
  );
}

/** What the next run does if the copy finished. It precedes the other facts, because it is the reason not to run the migration again yet. */
function nextRunText({ sentCopy, move, outcome, nextRunChecks }: UnrepeatableCopy): string {
  if (move === undefined) {
    const unless = nextRunChecks ? ", unless the operation's check shows that it ran" : '';
    return `${CONDITIONS[outcome]} next run can write the documents a second time${unless}.`;
  }
  return move.counts?.selected === 0
    ? `If documents were written to collection ${move.copy.source} after the runner counted, the copy can have taken them, and the next run then copies them into collection ${sentCopy.into} again.`
    : `${CONDITIONS[outcome]} next run copies the same documents into collection ${sentCopy.into} again.`;
}

/**
 * What an error says about a copy that the next run may repeat: only what is known. Don't add
 * advice here: the runner reports facts, and the steps are in the error reference, under
 * MIGRATION.COPY_OUTCOME_UNKNOWN.
 */
export function copyReport(copy: UnrepeatableCopy, earlier: NextRunRepeats): CopyReport {
  const { operationId, sentCopy, move, outcome } = copy;
  const source = move?.copy.source ?? sentCopy.runsOn;
  return {
    summary: `Operation ${operationId} ${SUMMARIES[outcome]}`,
    why: [
      ...(move === undefined
        ? [
            `Operation ${operationId} writes into collection ${sentCopy.into} with an aggregate that ends in ${sentCopy.stage}.`,
          ]
        : []),
      nextRunText(copy),
      ...(outcome === 'noAnswer'
        ? ['MongoDB can keep running a copy after the connection that sent it drops.']
        : []),
      ...(move === undefined
        ? []
        : [countsText(move.copy, move.counts), removalsText(move.copy, move.removals, 'notRun')]),
      ...earlierText(earlier),
      `${STEPS_REFERENCE}.`,
    ].join(' '),
    meta: {
      operationId,
      stage: sentCopy.stage,
      ...(source === sentCopy.into ? {} : { sourceCollection: source }),
      targetCollection: sentCopy.into,
      ...(outcome === 'finishedOnPrimary' ? { finishedOnPrimary: true } : {}),
      ...countsMeta(move?.counts),
      ...(move === undefined ? {} : { pendingSourceRemovals: move.removals }),
      ...earlierMeta(earlier),
    },
  };
}

/** What an error of another operation says about the moves before it whose source is not emptied yet. */
export function movesPendingRemovalReport(
  moves: readonly MovePendingRemoval[],
  earlier: NextRunRepeats,
): CopyReport | undefined {
  if (moves.length === 0) return undefined;
  const ids = moves.map(({ operationId }) => operationId);
  return {
    summary: `Operation${ids.length === 1 ? '' : 's'} ${joinedList(ids)} finished copying, but what empties the source may not have finished`,
    why: [
      ...moves.flatMap(({ operationId, copy, counts, removals }) => {
        const started = removals.filter((removal) => removal.started).map(({ id }) => id);
        const waiting = removals.filter((removal) => !removal.started).map(({ id }) => id);
        return [
          `Operation ${operationId} finished its copy and has no check, so the next run copies the documents that are still in collection ${copy.source} into collection ${copy.into} again.`,
          countsText(copy, counts),
          ...(started.length === 0 ? [] : [removalsText(copy, started, 'mayNotHaveFinished')]),
          ...(waiting.length === 0 ? [] : [removalsText(copy, waiting, 'notRun')]),
        ];
      }),
      ...earlierText(earlier),
      `${STEPS_REFERENCE}.`,
    ].join(' '),
    meta: {
      movesPendingRemoval: moves.map(({ operationId, copy, counts, removals }) => ({
        operationId,
        sourceCollection: copy.source,
        targetCollection: copy.into,
        ...countsMeta(counts),
        pendingSourceRemovals: removals.map(({ id }) => id),
      })),
      ...earlierMeta(earlier),
    },
  };
}
