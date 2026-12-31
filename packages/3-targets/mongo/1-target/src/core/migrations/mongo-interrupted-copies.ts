import type { CopyCounts, SentCopy } from './mongo-apply-progress';
import type { UnionCopy } from './mongo-out-copy-reruns';
import { joinedList } from './mongo-plan-text';

/** What the runner knows about a copy that it sent and whose outcome it did not learn. */
export interface InterruptedCopy {
  readonly operationId: string;
  readonly sent: SentCopy;
  /** The copy as a move into a time-series collection, when it has the form the planner prints. */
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
  /** Whether the next run skips the operation when its check shows that it ran. */
  readonly skippedByCheck: boolean;
}

export interface InterruptedCopyFacts {
  readonly state: string;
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

/** What the next run does when the copy finished: the reason not to start it yet, so it comes first. */
function nextRunText({ sent, move, finishedOnPrimary, skippedByCheck }: InterruptedCopy): string {
  const condition = finishedOnPrimary
    ? 'The copy finished on the primary, and a failover can still undo it. If it stays'
    : 'If the copy finished, or still finishes';
  if (move === undefined) {
    const unless = skippedByCheck ? ", unless the operation's check shows that it ran" : '';
    return `${condition}, the next run can write the documents a second time${unless}.`;
  }
  return move.counts?.selected === 0
    ? `${condition}, the next run adds each document that the copy took from collection ${move.copy.source} to collection ${sent.into} a second time.`
    : `${condition}, the next run adds the same documents to collection ${sent.into} a second time.`;
}

/**
 * What an error says about a copy whose outcome the runner did not learn: only what is known. What
 * to do is in the error reference, under the code, because it takes several steps, and the
 * command line, which writes the advice, knows nothing of MongoDB.
 */
export function interruptedCopyFacts(interrupted: InterruptedCopy): InterruptedCopyFacts {
  const { operationId, sent, move, finishedOnPrimary } = interrupted;
  const counts = move?.counts;
  const source = move?.copy.source ?? sent.source;
  const sentences = [
    ...(move === undefined
      ? [
          `Operation ${operationId} writes into collection ${sent.into} with an aggregate that ends in ${sent.stage}.`,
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
            ? 'The runner has no count from before the copy that shows whether it finished.'
            : `Just before the copy started, the runner counted ${documentsText(counts.target)} in collection ${sent.into}, and ${counts.selected} in collection ${move.copy.source} that the copy selects.`,
          ...removalsText(move.copy, move.removals),
        ]),
    'What comes before the next run is in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.',
  ];
  return {
    state: finishedOnPrimary
      ? `Operation ${operationId} finished its copy, which the next run can repeat, but MongoDB could not confirm that it was replicated`
      : `Operation ${operationId} was interrupted, and its copy may have finished or may still be running`,
    why: sentences.join(' '),
    meta: {
      operationId,
      stage: sent.stage,
      ...(source === sent.into ? {} : { sourceCollection: source }),
      targetCollection: sent.into,
      finishedOnPrimary,
      ...(counts === undefined
        ? {}
        : { countsBeforeCopy: { target: counts.target, selected: counts.selected } }),
      ...(move === undefined ? {} : { operationsNotRun: move.removals }),
    },
  };
}
