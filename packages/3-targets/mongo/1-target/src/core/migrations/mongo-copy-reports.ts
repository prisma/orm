import { ifDefined } from '@internal/utils/defined';
import type { CopyCounts, SentCopy } from './mongo-apply-progress';
import type { MoveWithCopiedDocumentsLeft, UnionCopy } from './mongo-out-copy-reruns';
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
  /** Set only for a move into a time-series collection, which is a copy followed by operations that remove the copied documents from its source. */
  readonly move:
    | {
        readonly copy: UnionCopy;
        readonly counts: CopyCounts | undefined;
        /** The operations that remove the copied documents from the source, none of which has run. */
        readonly removals: readonly string[];
      }
    | undefined;
  /** Whether the next run skips the operation if its check then shows that it ran. */
  readonly nextRunChecks: boolean;
}

/** A copy that finished before the apply stopped, and that is not a move into a time-series collection. */
interface OtherFinishedCopy {
  readonly operationId: string;
  readonly copy: Pick<SentCopy, 'stage' | 'into' | 'readsTarget'>;
}

/** What the next run repeats of the operations that finished before the apply stopped. */
export interface NextRunRepeats {
  /** The moves whose source may still hold copied documents. */
  readonly movesWithCopiedDocumentsLeft: readonly MoveWithCopiedDocumentsLeft[];
  /** The other copies that the next run repeats and that can then write the same documents again. */
  readonly otherCopies: readonly OtherFinishedCopy[];
  /** The ids of the operations without a check that are neither in `movesWithCopiedDocumentsLeft` nor in `otherCopies`. Ids are not unique, so an id here can equal that of another operation there. */
  readonly othersWithoutCheck: readonly string[];
  /** The ids of every operation without a check, in the order of the plan. */
  readonly withoutCheck: readonly string[];
  /** True when checks were off and an operation had finished: a run without checks repeats them all. */
  readonly repeatsAll: boolean;
}

export interface CopyReport {
  /** How far the otherCopies got, as sentences for the error's message. They stand between the reason for the failure and {@link STEPS_REFERENCE}. */
  readonly messageText: string;
  readonly why: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

export const STEPS_REFERENCE =
  'The steps that come before the next run are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.';

const OUTCOME_SENTENCES: Readonly<Record<CopyOutcome, string>> = {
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

function countsText(
  { into, source }: UnionCopy,
  counts: CopyCounts | undefined,
  finished: boolean,
): string {
  if (counts === undefined) {
    return 'The runner could not count the documents of the two collections exactly before the copy.';
  }
  const counted = `Just before the copy started, the runner counted ${documentsText(counts.target)} in ${counts.targetIsTimeSeries ? 'time-series ' : ''}collection ${into}, and ${counts.selected} in collection ${source} for the copy to add.`;
  if (counts.selected === 0) return counted;
  const sum = counts.target + counts.selected;
  return finished
    ? `${counted} If nothing else has changed collection ${into} since, it now holds ${sum}.`
    : `${counted} If nothing else has changed collection ${into}, it holds ${sum} once the copy has finished.`;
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

/** What an `$out` copy does when it is repeated. */
function repeatedOutText({ into, readsTarget }: OtherFinishedCopy['copy']): string {
  const reads = {
    yes: ` The copy also reads collection ${into}, so documents can end up there twice.`,
    ifSameDatabase:
      ' If that collection is in the database that this migration changes, the copy also reads it, so documents can end up there twice.',
    no: '',
  }[readsTarget];
  return `replaces everything in collection ${into}.${reads}`;
}

/** What the next run does. It precedes the other facts, because it is the reason not to run the migration again yet. */
function nextRunText({ sentCopy, move, outcome, nextRunChecks }: CopyUnsafeToRepeat): string {
  if (move === undefined) {
    const unless = nextRunChecks ? ", unless the operation's check shows that it ran" : '';
    return sentCopy.stage === '$out'
      ? `The next run repeats the copy${unless}. A repeated copy ${repeatedOutText(sentCopy)}`
      : `${CONDITIONS[outcome]} next run can write the documents a second time, or change them again${unless}.`;
  }
  return move.counts?.selected === 0
    ? `Collection ${move.copy.source} held no document for the copy to add just before it started. If documents were written there after that, the copy can have taken them, and the next run copies them into collection ${sentCopy.into} again.`
    : `${CONDITIONS[outcome]} next run copies the same documents into collection ${sentCopy.into} again.`;
}

function copyOfStoppedText(copy: CopyUnsafeToRepeat): readonly string[] {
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
      : [
          countsText(
            move.copy,
            move.counts,
            outcome === 'finished' || outcome === 'finishedOnPrimary',
          ),
          ...removalsText(move.copy, move.removals, 'notRun'),
        ]),
  ];
}

function moveText({ operationId, copy, counts, removals }: MoveWithCopiedDocumentsLeft) {
  const ids = (started: boolean) =>
    removals.filter((removal) => removal.started === started).map(({ id }) => id);
  return [
    ...(counts?.selected === 0
      ? [
          `Operation ${operationId} finished its copy and has no check, so the next run repeats it. Collection ${copy.source} held no document to copy just before the copy started. Only documents written there after that can be copied twice.`,
        ]
      : [
          `Operation ${operationId} finished its copy and has no check, so the next run copies the documents that are still in collection ${copy.source} into collection ${copy.into} again.`,
          countsText(copy, counts, true),
        ]),
    ...removalsText(copy, ids(true), 'mayNotHaveFinished'),
    ...removalsText(copy, ids(false), 'notRun'),
  ];
}

export function operationIdsUnsafeToRepeat(
  copyOfStopped: CopyUnsafeToRepeat | undefined,
  {
    movesWithCopiedDocumentsLeft: moves,
    otherCopies,
  }: Pick<NextRunRepeats, 'movesWithCopiedDocumentsLeft' | 'otherCopies'>,
): readonly string[] {
  return [...moves, ...otherCopies, ...(copyOfStopped === undefined ? [] : [copyOfStopped])].map(
    ({ operationId }) => operationId,
  );
}

/** The sentence that warns what another run can do at worst. In the message it stands directly before {@link STEPS_REFERENCE}. */
function worstEffectText(
  copyOfStopped: CopyUnsafeToRepeat | undefined,
  { movesWithCopiedDocumentsLeft: moves, otherCopies }: NextRunRepeats,
): string {
  const repeated = [
    ...(copyOfStopped === undefined ? [] : [copyOfStopped.sentCopy]),
    ...otherCopies.map(({ copy }) => copy),
  ];
  const onlyReplaces =
    moves.length === 0 &&
    repeated.every(({ stage, readsTarget }) => stage === '$out' && readsTarget !== 'yes');
  if (!onlyReplaces) return 'Another run now can write documents twice.';
  const targets = [...new Set(repeated.map(({ into }) => into))];
  return `Another run now replaces everything in collection${targets.length === 1 ? '' : 's'} ${joinedList(targets)}, also documents written there since.`;
}

/** The copies that finished before the operation at which the apply stopped, in one sentence. */
function earlierCopiesText({
  movesWithCopiedDocumentsLeft: moves,
  otherCopies,
}: NextRunRepeats): readonly string[] {
  const clauses = [
    ...moves.map(
      ({ operationId, copy: { source, into }, counts }) =>
        `operation ${operationId} finished its copy from collection ${source} into collection ${into}${counts?.selected === 0 ? '' : `, and collection ${source} may still hold documents that it copied`}`,
    ),
    ...otherCopies.map(
      ({ operationId, copy }) =>
        `operation ${operationId} finished its copy into collection ${copy.into}`,
    ),
  ];
  return clauses.length === 0 ? [] : [`Before the failure, ${clauses.join('; ')}.`];
}

function othersText({ othersWithoutCheck: others, repeatsAll }: NextRunRepeats): readonly string[] {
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

function copyOfStoppedMeta({ operationId, sentCopy, move }: CopyUnsafeToRepeat) {
  const source = move?.copy.source ?? sentCopy.runsOn;
  return {
    operationId,
    stage: sentCopy.stage,
    ...(source === sentCopy.into ? {} : { sourceCollection: source }),
    targetCollection: sentCopy.into,
    ...countsMeta(move?.counts),
    ...(move === undefined ? {} : { operationsLeftToRemoveCopiedDocuments: move.removals }),
  };
}

/**
 * What an error says about the copies that the next run may repeat, or `undefined` when there are
 * none. `copyOfStopped` is the one sent by the operation at which the apply stopped, if it sent one;
 * `repeats` holds those of the operations before it. State only facts here, and no advice: the
 * steps for the user are in the error reference, under MIGRATION.COPY_OUTCOME_UNKNOWN.
 */
export function copyReport(
  copyOfStopped: CopyUnsafeToRepeat | undefined,
  repeats: NextRunRepeats,
): CopyReport | undefined {
  const { movesWithCopiedDocumentsLeft: moves, otherCopies, withoutCheck } = repeats;
  if (operationIdsUnsafeToRepeat(copyOfStopped, repeats).length === 0) return undefined;
  return {
    messageText: [
      ...(copyOfStopped === undefined ? [] : [OUTCOME_SENTENCES[copyOfStopped.outcome]]),
      ...earlierCopiesText(repeats),
      worstEffectText(copyOfStopped, repeats),
    ].join(' '),
    why: [
      ...(copyOfStopped === undefined ? [] : copyOfStoppedText(copyOfStopped)),
      ...moves.flatMap(moveText),
      ...otherCopies.map(({ operationId, copy }) => {
        const finished = `Operation ${operationId} finished its copy into collection ${copy.into}, with an aggregate that ends in ${copy.stage}.`;
        return copy.stage === '$out'
          ? `${finished} The next run repeats it. A repeated copy ${repeatedOutText(copy)}`
          : `${finished} The next run repeats it, and can then write the documents a second time, or change them again.`;
      }),
      ...othersText(repeats),
      STEPS_REFERENCE,
    ].join(' '),
    meta: {
      ...(copyOfStopped === undefined ? {} : copyOfStoppedMeta(copyOfStopped)),
      ...(moves.length === 0
        ? {}
        : {
            movesWithCopiedDocumentsLeft: moves.map(({ operationId, copy, counts, removals }) => ({
              operationId,
              sourceCollection: copy.source,
              targetCollection: copy.into,
              ...countsMeta(counts),
              operationsLeftToRemoveCopiedDocuments: removals.map(({ id }) => id),
            })),
          }),
      ...(withoutCheck.length === 0 ? {} : { earlierOperationsWithoutCheck: withoutCheck }),
    },
  };
}
