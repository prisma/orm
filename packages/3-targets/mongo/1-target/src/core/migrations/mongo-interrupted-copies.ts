import { ifDefined } from '@internal/utils/defined';
import type { CopyCounts, SentCopy } from './mongo-apply-progress';
import type { FinishedMove, UnionCopy } from './mongo-out-copy-reruns';
import { joinedList } from './mongo-plan-text';

/** How a copy that the runner sent ended, as far as the runner learned it. */
export type CopyOutcome =
  /** No answer came: it may still be running. */
  | 'unknown'
  /** The primary ran it to its end, and its replication is not confirmed. */
  | 'finishedOnPrimary'
  /** The server answered, and neither its end nor its replication is confirmed. */
  | 'notConfirmed'
  /** The server answered that it finished; something after it failed. */
  | 'finished';

/** What the runner knows about a copy that the next run may repeat. */
export interface RepeatableCopy {
  readonly operationId: string;
  readonly sentCopy: SentCopy;
  readonly outcome: CopyOutcome;
  /** What is known only of a move into a time-series collection, which operations after it empty the source of; `undefined` for any other copy. */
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

/** What the next run does with the operations that ran before the one that the apply stopped at. */
export interface EarlierOperations {
  /** Those without a check. */
  readonly repeated: readonly string[];
  /** Whether checks were off, so that a run repeats every operation. */
  readonly checksOff: boolean;
}

export interface CopyReport {
  /** What the error's message says before the reason. */
  readonly summary: string;
  readonly why: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

const STEPS =
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN';

const SUMMARIES: Readonly<Record<CopyOutcome, string>> = {
  unknown: 'was interrupted, and its copy may have finished or may still be running',
  finishedOnPrimary:
    'finished its copy on the primary, but MongoDB could not confirm that it was replicated',
  notConfirmed: 'may have finished its copy, but MongoDB could not confirm that it was replicated',
  finished: 'failed after its copy finished',
};

const CONDITIONS: Readonly<Record<CopyOutcome, string>> = {
  unknown: 'If the copy finished, or still finishes, the',
  finishedOnPrimary: 'Unless a failover undoes the copy, the',
  notConfirmed: 'If the copy finished, the',
  finished: 'The',
};

function documentsText(count: number): string {
  return count === 1 ? '1 document' : `${count} documents`;
}

function countsText(copy: UnionCopy, counts: CopyCounts | undefined): string {
  return counts === undefined
    ? 'The runner has no exact counts from before the copy.'
    : `Just before the copy started, the runner counted ${documentsText(counts.target)} in collection ${copy.into}, and ${counts.selected} in collection ${copy.source} that the copy selects.`;
}

function removalsText(copy: UnionCopy, ids: readonly string[], state: 'run' | 'finished'): string {
  const one = ids.length === 1;
  const what =
    copy.filters.length === 0
      ? `which drops collection ${copy.source},`
      : `which ${one ? 'deletes' : 'delete'} the copied documents from collection ${copy.source},`;
  const not = state === 'finished' ? 'may not have finished' : `${one ? 'has' : 'have'} not run`;
  return `Operation${one ? '' : 's'} ${joinedList(ids)}, ${what} ${not}.`;
}

function earlierText({ repeated, checksOff }: EarlierOperations): readonly string[] {
  if (checksOff) {
    return ['With checks turned off, the next run repeats every operation that ran before.'];
  }
  if (repeated.length === 0) return [];
  return [
    repeated.length === 1
      ? `The next run repeats operation ${repeated[0]}, which ran before and has no check.`
      : `The next run repeats operations ${joinedList(repeated)}, which ran before and have no check.`,
  ];
}

function earlierMeta({ repeated }: EarlierOperations): Readonly<Record<string, unknown>> {
  return repeated.length === 0 ? {} : { repeatedOperations: repeated };
}

function countsMeta(counts: CopyCounts | undefined): Readonly<Record<string, unknown>> {
  return ifDefined(
    'countsBeforeCopy',
    counts === undefined ? undefined : { inTarget: counts.target, selected: counts.selected },
  );
}

/** What the next run does if the copy finished. It precedes the other facts, because it is the reason not to run the migration again yet. */
function nextRunText({ sentCopy, move, outcome, nextRunChecks }: RepeatableCopy): string {
  if (move === undefined) {
    const unless = nextRunChecks ? ", unless the operation's check shows that it ran" : '';
    return `${CONDITIONS[outcome]} next run can write the documents a second time${unless}.`;
  }
  return move.counts?.selected === 0
    ? `If documents were written to collection ${move.copy.source} after the runner counted, the copy can have taken them, and the next run then copies them into collection ${sentCopy.into} again.`
    : `${CONDITIONS[outcome]} next run copies the same documents into collection ${sentCopy.into} again.`;
}

/**
 * What an error says about a copy that the next run may repeat: only what is known. What to do is
 * in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN. The runner gives no advice, and the
 * command line, which does, knows nothing of MongoDB.
 */
export function copyReport(copy: RepeatableCopy, earlier: EarlierOperations): CopyReport {
  const { operationId, sentCopy, move, outcome } = copy;
  const source = move?.copy.source ?? sentCopy.runsOn;
  return {
    summary: `Operation ${operationId} ${SUMMARIES[outcome]}. ${STEPS}`,
    why: [
      ...(move === undefined
        ? [
            `Operation ${operationId} writes into collection ${sentCopy.into} with an aggregate that ends in ${sentCopy.stage}.`,
          ]
        : []),
      nextRunText(copy),
      ...(outcome === 'unknown'
        ? ['MongoDB can keep running a copy after the connection that sent it drops.']
        : []),
      ...(move === undefined
        ? []
        : [countsText(move.copy, move.counts), removalsText(move.copy, move.removals, 'run')]),
      ...earlierText(earlier),
      `${STEPS}.`,
    ].join(' '),
    meta: {
      operationId,
      stage: sentCopy.stage,
      ...(source === sentCopy.into ? {} : { sourceCollection: source }),
      targetCollection: sentCopy.into,
      ...(outcome === 'finishedOnPrimary' ? { finishedOnPrimary: true } : {}),
      ...countsMeta(move?.counts),
      ...(move === undefined ? {} : { sourceRemovalsNotRun: move.removals }),
      ...earlierMeta(earlier),
    },
  };
}

/** What an error of another operation says about the moves before it whose source is not emptied yet. */
export function finishedMovesReport(
  moves: readonly FinishedMove[],
  earlier: EarlierOperations,
): CopyReport | undefined {
  if (moves.length === 0) return undefined;
  const ids = moves.map(({ operationId }) => operationId);
  return {
    summary: `Operation${ids.length === 1 ? '' : 's'} ${joinedList(ids)} finished copying, but the source is not emptied yet. ${STEPS}`,
    why: [
      ...moves.flatMap(({ operationId, copy, counts, removals }) => {
        const started = removals.filter((removal) => removal.started).map(({ id }) => id);
        const waiting = removals.filter((removal) => !removal.started).map(({ id }) => id);
        return [
          `Operation ${operationId} finished its copy and has no check, so the next run copies the documents that are still in collection ${copy.source} into collection ${copy.into} again.`,
          countsText(copy, counts),
          ...(started.length === 0 ? [] : [removalsText(copy, started, 'finished')]),
          ...(waiting.length === 0 ? [] : [removalsText(copy, waiting, 'run')]),
        ];
      }),
      ...earlierText(earlier),
      `${STEPS}.`,
    ].join(' '),
    meta: {
      finishedMoves: moves.map(({ operationId, copy, counts, removals }) => ({
        operationId,
        sourceCollection: copy.source,
        targetCollection: copy.into,
        ...countsMeta(counts),
        sourceRemovalsNotFinished: removals.map(({ id }) => id),
      })),
      ...earlierMeta(earlier),
    },
  };
}
