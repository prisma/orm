import { ifDefined } from '@internal/utils/defined';
import type { CopyCounts, SentCopy } from './mongo-apply-progress';
import type { MoveWithSourceNotEmptied, UnionCopy } from './mongo-out-copy-reruns';
import { joinedList } from './mongo-plan-text';

/** What the runner knows about how a copy ended. */
export type CopyOutcome =
  /** No answer came, or an error that does not show whether the copy ended. It may still be running. */
  | 'noAnswer'
  /** The primary ran it to its end, and its replication is not confirmed. */
  | 'finishedOnPrimary'
  /** The server answered a `$merge` with a write-concern error, which does not show whether the copy ran to its end. */
  | 'writeConcernFailed'
  /** The server refused a `$merge` while it ran. What it wrote before that stays. */
  | 'stoppedPartway'
  /** The server answered that it finished; something after it failed. */
  | 'finished';

/** What the runner knows about a copy that the next run may repeat, and that can then write the same documents again. */
export interface CopyUnsafeToRepeat {
  readonly operationId: string;
  readonly sentCopy: SentCopy;
  readonly outcome: CopyOutcome;
  /** Set only for a move into a time-series collection, which is a copy followed by operations that empty its source. */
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

/** What the next run repeats of the operations that finished before the apply stopped. */
export interface NextRunRepeats {
  /** The moves whose source may still hold copied documents. */
  readonly moves: readonly MoveWithSourceNotEmptied[];
  /** The other copies that the next run repeats and that can then write the same documents again. */
  readonly copies: readonly Pick<CopyUnsafeToRepeat, 'operationId' | 'sentCopy'>[];
  /** The ids of the remaining operations without a check. One can also occur in `moves` or `copies`, because two operations can have the same id. */
  readonly others: readonly string[];
  /** The ids of every operation without a check, in the order of the plan. */
  readonly withoutCheck: readonly string[];
  /** True when checks were off and an operation had finished: a run without checks repeats them all. */
  readonly repeatsAll: boolean;
}

export interface CopyReport {
  /** How far the copies got, as sentences for the error's message. They stand between the reason for the failure and `STEPS_REFERENCE`. */
  readonly state: string;
  readonly why: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

export const STEPS_REFERENCE =
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.';

const STATES: Readonly<Record<CopyOutcome, string>> = {
  noAnswer: 'Its copy may have finished or may still be running.',
  finishedOnPrimary: 'Its copy finished on the primary, and a failover can still undo it.',
  writeConcernFailed: 'Its copy may be incomplete, or finished and not replicated.',
  stoppedPartway: 'What its copy wrote before that stays.',
  finished: 'Its copy had finished.',
};

const CONDITIONS: Readonly<Record<CopyOutcome, string>> = {
  noAnswer: 'If the copy finished, or still finishes, the',
  finishedOnPrimary: 'Unless a failover undoes the copy, the',
  writeConcernFailed: 'If the copy finished, the',
  stoppedPartway: 'The',
  finished: 'The',
};

function documentsText(count: number): string {
  return count === 1 ? '1 document' : `${count} documents`;
}

function countsText({ into, source }: UnionCopy, counts: CopyCounts | undefined): string {
  if (counts === undefined) {
    return 'The runner could not count the documents of the two collections exactly before the copy.';
  }
  const counted = `Just before the copy started, the runner counted ${documentsText(counts.target)} in collection ${into}, and ${counts.selected} in collection ${source} for the copy to add.`;
  return counts.selected === 0
    ? counted
    : `${counted} If nothing else has changed collection ${into}, it holds ${counts.target + counts.selected} once the copy has finished.`;
}

function removalsText(
  copy: UnionCopy,
  ids: readonly string[],
  state: 'notRun' | 'mayNotHaveFinished',
): readonly string[] {
  if (ids.length === 0) return [];
  const one = ids.length === 1;
  const what =
    copy.filters.length === 0
      ? `which drops collection ${copy.source},`
      : `which ${one ? 'deletes' : 'delete'} the copied documents from collection ${copy.source},`;
  const not =
    state === 'mayNotHaveFinished' ? 'may not have finished' : `${one ? 'has' : 'have'} not run`;
  return [`Operation${one ? '' : 's'} ${joinedList(ids)}, ${what} ${not}.`];
}

/** What happens when the next run repeats a copy that is not a move into a time-series collection. */
function repetitionText({ stage, into }: SentCopy): string {
  return stage === '$out'
    ? `replaces everything in collection ${into} with what it writes, and can write documents a second time if it reads collection ${into} itself`
    : 'can write the documents a second time, or change them again';
}

/** What the next run does. It precedes the other facts, because it is the reason not to run the migration again yet. */
function nextRunText({ sentCopy, move, outcome, nextRunChecks }: CopyUnsafeToRepeat): string {
  if (move === undefined) {
    const unless = nextRunChecks ? ", unless the operation's check shows that it ran" : '';
    return `${CONDITIONS[outcome]} next run ${repetitionText(sentCopy)}${unless}.`;
  }
  return move.counts?.selected === 0
    ? `Collection ${move.copy.source} held no document for the copy to add just before it started. If documents were written there after that, the copy can have taken them, and the next run copies them into collection ${sentCopy.into} again.`
    : `${CONDITIONS[outcome]} next run copies the same documents into collection ${sentCopy.into} again.`;
}

function currentText(copy: CopyUnsafeToRepeat): readonly string[] {
  const { operationId, sentCopy, move, outcome } = copy;
  return [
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
      : [countsText(move.copy, move.counts), ...removalsText(move.copy, move.removals, 'notRun')]),
  ];
}

function moveText({ operationId, copy, counts, removals }: MoveWithSourceNotEmptied) {
  const ids = (started: boolean) =>
    removals.filter((removal) => removal.started === started).map(({ id }) => id);
  return [
    `Operation ${operationId} finished its copy and has no check, so the next run copies the documents that are still in collection ${copy.source} into collection ${copy.into} again.`,
    countsText(copy, counts),
    ...removalsText(copy, ids(true), 'mayNotHaveFinished'),
    ...removalsText(copy, ids(false), 'notRun'),
  ];
}

/** The operations whose repetition by the next run can write documents twice or overwrite them. */
export function operationsUnsafeToRepeat(
  current: CopyUnsafeToRepeat | undefined,
  { moves, copies }: Pick<NextRunRepeats, 'moves' | 'copies'>,
): readonly string[] {
  return [...moves, ...copies, ...(current === undefined ? [] : [current])].map(
    ({ operationId }) => operationId,
  );
}

function othersText({ others, repeatsAll }: NextRunRepeats): readonly string[] {
  if (repeatsAll) {
    return [
      'With checks turned off, as in this run, the next run repeats every operation that ran before.',
    ];
  }
  if (others.length === 0) return [];
  return [
    others.length === 1
      ? `The next run repeats operation ${others[0]}, too, which ran before and has no check.`
      : `The next run repeats operations ${joinedList(others)}, too, which ran before and have no check.`,
  ];
}

function countsMeta(counts: CopyCounts | undefined): Readonly<Record<string, unknown>> {
  return ifDefined(
    'countsBeforeCopy',
    counts === undefined ? undefined : { inTarget: counts.target, selected: counts.selected },
  );
}

function currentMeta({ operationId, sentCopy, move }: CopyUnsafeToRepeat) {
  const source = move?.copy.source ?? sentCopy.runsOn;
  return {
    operationId,
    stage: sentCopy.stage,
    ...(source === sentCopy.into ? {} : { sourceCollection: source }),
    targetCollection: sentCopy.into,
    ...countsMeta(move?.counts),
    ...(move === undefined ? {} : { operationsLeftToEmptySource: move.removals }),
  };
}

/**
 * What an error says about the copies that the next run may repeat. `current` is the copy sent by
 * the operation at which the apply stopped; `repeats` holds the earlier ones. `undefined` when
 * there is none. Only what is known: don't add advice here. The runner reports facts, and the steps are in the error
 * reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.
 */
export function copyReport(
  current: CopyUnsafeToRepeat | undefined,
  repeats: NextRunRepeats,
): CopyReport | undefined {
  const { moves, copies, withoutCheck } = repeats;
  if (operationsUnsafeToRepeat(current, repeats).length === 0) return undefined;
  return {
    state: [
      ...(current === undefined ? [] : [STATES[current.outcome]]),
      ...moves.map(
        ({ operationId, copy: { source, into } }) =>
          `Before that, operation ${operationId} copied documents from collection ${source} into collection ${into}, and they may not all have been removed from collection ${source}.`,
      ),
      ...copies.map(
        ({ operationId, sentCopy }) =>
          `Before that, operation ${operationId} finished its copy into collection ${sentCopy.into}.`,
      ),
      'Another run now can write documents twice.',
    ].join(' '),
    why: [
      ...(current === undefined ? [] : currentText(current)),
      ...moves.flatMap(moveText),
      ...copies.map(
        ({ operationId, sentCopy }) =>
          `Operation ${operationId} finished its copy into collection ${sentCopy.into}, with an aggregate that ends in ${sentCopy.stage}. The next run repeats it: it ${repetitionText(sentCopy)}.`,
      ),
      ...othersText(repeats),
      STEPS_REFERENCE,
    ].join(' '),
    meta: {
      ...(current === undefined ? {} : currentMeta(current)),
      ...(moves.length === 0
        ? {}
        : {
            movesWithSourceNotEmptied: moves.map(({ operationId, copy, counts, removals }) => ({
              operationId,
              sourceCollection: copy.source,
              targetCollection: copy.into,
              ...countsMeta(counts),
              operationsLeftToEmptySource: removals.map(({ id }) => id),
            })),
          }),
      ...(withoutCheck.length === 0 ? {} : { earlierOperationsWithoutCheck: withoutCheck }),
    },
  };
}
