import type { CopyCounts, SentCopy } from './mongo-apply-progress';
import type { UnionCopy } from './mongo-out-copy-reruns';
import { joinedList } from './mongo-plan-text';

/** What the runner knows about a copy that it sent and whose outcome it did not learn. */
export interface InterruptedCopy {
  readonly operationId: string;
  readonly sentCopy: SentCopy;
  /** What is known only of a move into a time-series collection in the form the planner prints; `undefined` for any other copy. */
  readonly move:
    | {
        readonly copy: UnionCopy;
        readonly counts: CopyCounts | undefined;
        /** The operations that empty the source, none of which has run. */
        readonly removals: readonly string[];
      }
    | undefined;
  /** Whether the primary ran the copy to its end, and only its replication is not confirmed. */
  readonly finishedOnPrimary: boolean;
  /** Whether the next run skips the operation if its check then shows that it ran. */
  readonly nextRunChecks: boolean;
}

export interface InterruptedCopyReport {
  /** What the error's message begins with. */
  readonly summary: string;
  readonly why: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

function documentsText(count: number): string {
  return count === 1 ? '1 document' : `${count} documents`;
}

function removalsText(copy: UnionCopy, ids: readonly string[]): readonly string[] {
  const { source } = copy;
  if (ids.length === 0) return [];
  if (copy.filters.length === 0) {
    return [`Operation ${ids[0]}, which drops collection ${source}, has not run.`];
  }
  return [
    ids.length === 1
      ? `Operation ${ids[0]}, which deletes the copied documents from collection ${source}, has not run.`
      : `Operations ${joinedList(ids)}, which delete the copied documents from collection ${source}, have not run.`,
  ];
}

/** What the next run does if the copy finished. It precedes the other facts, because it is the reason not to run the migration again yet. */
function nextRunText({
  sentCopy,
  move,
  finishedOnPrimary,
  nextRunChecks,
}: InterruptedCopy): string {
  const condition = finishedOnPrimary
    ? 'The copy finished on the primary. Unless a failover undoes it'
    : 'If the copy finished, or still finishes';
  if (move === undefined) {
    const unless = nextRunChecks ? ", unless the operation's check shows that it ran" : '';
    return `${condition}, the next run can write the documents a second time${unless}.`;
  }
  return move.counts?.selected === 0
    ? `${finishedOnPrimary ? 'The copy finished on the primary. ' : ''}If documents were written to collection ${move.copy.source} after the runner counted, the copy can have taken them, and the next run then adds them to collection ${sentCopy.into} a second time.`
    : `${condition}, the next run adds the same documents to collection ${sentCopy.into} a second time.`;
}

/**
 * What an error says about a copy whose outcome the runner did not learn: only what is known. What
 * to do is in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN. The runner gives no
 * advice, and the command line, which does, knows nothing of MongoDB.
 */
export function interruptedCopyReport(interrupted: InterruptedCopy): InterruptedCopyReport {
  const { operationId, sentCopy, move, finishedOnPrimary } = interrupted;
  const counts = move?.counts;
  const source = move?.copy.source ?? sentCopy.runsOn;
  const sentences = [
    ...(move === undefined
      ? [
          `Operation ${operationId} writes into collection ${sentCopy.into} with an aggregate that ends in ${sentCopy.stage}.`,
        ]
      : []),
    nextRunText(interrupted),
    ...(finishedOnPrimary
      ? []
      : ['MongoDB can keep running a copy after the connection that sent it drops.']),
    ...(move === undefined
      ? []
      : [
          counts === undefined
            ? 'The runner has no exact counts from before the copy, so counting now cannot show whether it finished.'
            : `Just before the copy started, the runner counted ${documentsText(counts.target)} in collection ${sentCopy.into}, and ${counts.selected} in collection ${move.copy.source} that the copy selects.`,
          ...removalsText(move.copy, move.removals),
        ]),
    'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.',
  ];
  return {
    summary: finishedOnPrimary
      ? `Operation ${operationId} finished its copy, but MongoDB could not confirm that it was replicated, and another run can write the documents a second time`
      : `Operation ${operationId} was interrupted, and its copy may have finished or may still be running`,
    why: sentences.join(' '),
    meta: {
      operationId,
      stage: sentCopy.stage,
      ...(source === sentCopy.into ? {} : { sourceCollection: source }),
      targetCollection: sentCopy.into,
      ...(finishedOnPrimary ? { finishedOnPrimary } : {}),
      ...(counts === undefined
        ? {}
        : { countsBeforeCopy: { inTarget: counts.target, selected: counts.selected } }),
      ...(move === undefined ? {} : { sourceRemovalsNotRun: move.removals }),
    },
  };
}
