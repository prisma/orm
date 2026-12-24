import { canonicalize } from '@internal/mongo-contract';
import {
  type AnyMongoMigrationOperation,
  DropCollectionCommand,
  isMongoDmlOperation,
} from '@internal/mongo-query-ast/control';
import { RawAggregateCommand, RawDeleteManyCommand } from '@internal/mongo-query-ast/execution';
import {
  type ApplyProgress,
  type CopyCounts,
  operationsThatMayHaveRun,
} from './mongo-apply-progress';
import { joinedList } from './mongo-plan-text';

/**
 * A copy the planner prints for a move into a time-series collection: a data transform whose run
 * reads its target, adds documents of one source with `$unionWith` stages, and writes them all back
 * with `$out`. `filters` holds the `$match` of each `$unionWith` pipeline, one for each group of
 * models; it is empty for a copy of every document of the source, as the rename route prints.
 */
export interface UnionCopy {
  readonly id: string;
  readonly into: string;
  readonly source: string;
  readonly filters: readonly Record<string, unknown>[];
}

interface Union {
  readonly coll: string;
  readonly filter: Record<string, unknown> | undefined;
  readonly whole: boolean;
}

/** The stages the planner writes after a copy's `$match`: each writes every document it reads, so none drops one the filter selects. */
const REWRITE_STAGES = new Set(['$set', '$addFields', '$unset']);

function rewritesOnly(stages: readonly unknown[]): boolean {
  return stages.every((stage) => {
    if (typeof stage !== 'object' || stage === null) return false;
    const keys = Object.keys(stage);
    return keys.length === 1 && keys.every((key) => REWRITE_STAGES.has(key));
  });
}

function unionOf(stage: unknown): Union | undefined {
  if (typeof stage !== 'object' || stage === null) return undefined;
  const union: unknown = Reflect.get(stage, '$unionWith');
  if (typeof union === 'string') return { coll: union, filter: undefined, whole: true };
  if (typeof union !== 'object' || union === null) return undefined;
  const coll: unknown = Reflect.get(union, 'coll');
  if (typeof coll !== 'string') return undefined;
  const pipeline: unknown = Reflect.get(union, 'pipeline');
  if (pipeline === undefined) return { coll, filter: undefined, whole: true };
  if (!Array.isArray(pipeline)) return undefined;
  const [first, ...rest]: unknown[] = pipeline;
  if (first === undefined) return { coll, filter: undefined, whole: true };
  const match: unknown =
    typeof first === 'object' && first !== null ? Reflect.get(first, '$match') : undefined;
  if (!rewritesOnly(rest)) return undefined;
  return {
    coll,
    filter: typeof match === 'object' && match !== null ? { ...match } : undefined,
    whole: false,
  };
}

function outOf(stage: unknown): string | undefined {
  if (typeof stage !== 'object' || stage === null) return undefined;
  const out: unknown = Reflect.get(stage, '$out');
  if (typeof out === 'string') return out;
  if (typeof out !== 'object' || out === null) return undefined;
  const coll: unknown = Reflect.get(out, 'coll');
  return typeof coll === 'string' && Reflect.get(out, 'db') === undefined ? coll : undefined;
}

/**
 * The copy `operation` is, when it is one the planner prints for a move into a time-series
 * collection. That copy has no check, so a run that finished it ran it: a copy with an after-check
 * may have been skipped, which proves nothing about what its target holds.
 */
export function unionCopyOf(operation: AnyMongoMigrationOperation): UnionCopy | undefined {
  if (
    !isMongoDmlOperation(operation) ||
    operation.operationClass !== 'data' ||
    operation.postcheck.length > 0
  ) {
    return undefined;
  }
  const [plan, ...more] = operation.run;
  const command = plan?.command;
  if (more.length > 0 || !(command instanceof RawAggregateCommand)) return undefined;
  const stages = command.pipeline;
  const into = outOf(stages.at(-1));
  const unions = stages.slice(0, -1).map(unionOf);
  const [first] = unions;
  if (first === undefined || into !== command.collection) return undefined;
  const source = first.coll;
  if (source === into) return undefined;
  if (first.whole) {
    return unions.length === 1 ? { id: operation.id, into, source, filters: [] } : undefined;
  }
  const filters = unions.flatMap((union) =>
    union?.coll === source && !union.whole && union.filter !== undefined ? [union.filter] : [],
  );
  return filters.length === unions.length ? { id: operation.id, into, source, filters } : undefined;
}

function dropsSource(operation: AnyMongoMigrationOperation, copy: UnionCopy): boolean {
  return (
    !isMongoDmlOperation(operation) &&
    operation.execute.some(
      ({ command }) =>
        command instanceof DropCollectionCommand && command.collection === copy.source,
    )
  );
}

function deletesFromSource(
  operation: AnyMongoMigrationOperation,
  copy: UnionCopy,
  filter: Record<string, unknown>,
): boolean {
  if (!isMongoDmlOperation(operation)) return false;
  const [plan, ...more] = operation.run;
  const command = plan?.command;
  return (
    more.length === 0 &&
    command instanceof RawDeleteManyCommand &&
    command.collection === copy.source &&
    canonicalize(command.filter) === canonicalize(filter)
  );
}

/**
 * The index of each step after the copy at `index` that removes what the copy took from its
 * source: the delete with the filter of each `$unionWith` stage, or, for a copy of the whole
 * source, its drop. `undefined` when one of them is missing.
 */
function removalsOf(
  operations: readonly AnyMongoMigrationOperation[],
  index: number,
  copy: UnionCopy,
): readonly number[] | undefined {
  const removes =
    copy.filters.length === 0
      ? [(operation: AnyMongoMigrationOperation) => dropsSource(operation, copy)]
      : copy.filters.map(
          (filter) => (operation: AnyMongoMigrationOperation) =>
            deletesFromSource(operation, copy, filter),
        );
  const found = removes.map((removes) =>
    operations.findIndex((later, laterIndex) => laterIndex > index && removes(later)),
  );
  return found.every((removal) => removal !== -1) ? found : undefined;
}

/** Names the database, so that a shell opened on another one does not answer for an empty collection. */
function collectionInShell(databaseName: string, collection: string): string {
  return `db.getSiblingDB(${JSON.stringify(databaseName)}).getCollection(${JSON.stringify(collection)})`;
}

function duplicatesText(into: string, databaseName: string): string {
  return `To find them, group collection ${into} by _id and keep each _id that appears more than once, for example with ${collectionInShell(databaseName, into)}.aggregate([{ $group: { _id: '$_id', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }], { readPreference: "primary" }) in mongosh.`;
}

function documentsText(count: number): string {
  return count === 1 ? '1 document' : `${count} documents`;
}

/**
 * What to do when the user cannot tell which documents of `copy`'s two collections are which: no
 * comparison of documents can prove that one was copied, so the user settles it by hand, and the
 * text says what the re-run then does with the source.
 */
function settleByHandText(copy: UnionCopy): string {
  const { into, source } = copy;
  const rerun =
    copy.filters.length === 0
      ? `The next run copies every document of collection ${source} into collection ${into} again, then drops collection ${source}`
      : `The next run copies every document of collection ${source} that the copy selects into collection ${into} again, then deletes them from collection ${source}`;
  return `delete nothing from either collection, and do not run the command again, until you have compared the documents of collections ${into} and ${source} by hand, not their number, and settled which each should keep: only you can tell which of their documents are which. ${rerun}, so before you run it, ${copy.filters.length === 0 ? `leave in collection ${source} only the documents that collection ${into} does not hold yet` : `leave in collection ${source} every document the copy does not select, and of those it selects only the ones that collection ${into} does not hold yet`}.`;
}

/**
 * The `mongosh` command that lists a copy while it runs. `$currentOp` can show a copy as the write
 * it is making, as an operation without a namespace, or as a `getMore`. So the query names no
 * shape of a copy: it leaves out the operations it knows to be reads.
 */
function runningCopyQuery(databases: readonly string[]): string {
  return `db.getSiblingDB("admin").aggregate([{ $currentOp: { allUsers: true } }, { $match: { active: true, $or: [{ ns: { $in: ["", null] }, lsid: { $exists: true } }, { $expr: { $in: [{ $first: { $split: ["$ns", "."] } }, [${databases.map((name) => JSON.stringify(name)).join(', ')}]] }, op: { $ne: "query" }, "command.count": { $exists: false }, "command.distinct": { $exists: false }, $nor: [{ "command.pipeline": { $exists: true }, "command.pipeline.$out": { $exists: false }, "command.pipeline.$merge": { $exists: false } }, { "cursor.originatingCommand": { $exists: true }, "cursor.originatingCommand.pipeline.$out": { $exists: false }, "cursor.originatingCommand.pipeline.$merge": { $exists: false } }] }] } }], { readPreference: "primary" })`;
}

/** How to tell that a copy whose connection dropped has ended. The error reference says how to end it, and what to do when the server refuses the query. */
function copyEndedText(
  into: string,
  databases: readonly string[],
  stage: '$out' | '$merge' = '$out',
  compares = true,
): string {
  const shownAs =
    stage === '$merge' ? `an update of collection ${into}` : 'a write to a temporary collection';
  return `check that it is no longer running: MongoDB can keep running an aggregate that ends in ${stage} after the connection that sent it drops. Stop the application's writes until the command has succeeded. In mongosh, connected to the primary, run ${runningCopyQuery(databases)}. It lists the copy while it runs, at times as ${shownAs}. When it lists nothing, run it again after a few seconds: if it still lists nothing, the copy has most likely ended. ${compares ? 'To compare the documents, to end' : 'To end'} the copy instead of waiting, or if the server refuses the query, follow "Checking that a MongoDB copy has ended" in the error reference for MIGRATION.EXECUTION_FAILED.`;
}

/** Why an empty list does not allow the source to be emptied, for a text that does not say it otherwise. */
function neverEmptyText(onlyWhen: string): string {
  return `Never empty a collection the copy reads because the query lists nothing: do that only when ${onlyWhen}.`;
}

const UNCHANGED = 'nothing wrote to or deleted from either collection since the apply started';

/** Why writes to both collections of `copy` must still be stopped before its source is emptied by hand. */
function writesStoppedText(copy: UnionCopy, single: boolean): string {
  const { into, source } = copy;
  const removal =
    copy.filters.length === 0
      ? `deleting the documents of collection ${source} or dropping it also removes`
      : single
        ? 'that delete also removes'
        : 'those deletes also remove';
  return `Writes to collections ${into} and ${source} must still be stopped: ${removal} any document written to collection ${source} since the copy, which the copy did not take.`;
}

/** {@link writesStoppedText}, then what to do when the user cannot be sure that nothing wrote to either collection, leading into what to do otherwise. */
function writesStoppedUnlessUnsureText(copy: UnionCopy, single: boolean): string {
  return `${writesStoppedText(copy, single)} If you cannot be sure that ${UNCHANGED}, ${settleByHandText(copy)} Otherwise`;
}

function unfinishedDeleteText(
  copy: UnionCopy,
  deleteIds: readonly string[],
  databaseName: string,
): string {
  const { id, into, source } = copy;
  const one = deleteIds.length === 1;
  const deletes = one
    ? `operation ${deleteIds[0]}, which deletes them from collection ${source}, has not finished`
    : `operations ${joinedList(deleteIds)}, which delete them from collection ${source}, have not finished`;
  const finish = one
    ? `finish that delete yourself, on collection ${source} with the filter and collation of its deleteDocuments call in the migration's migration.ts`
    : `finish those deletes yourself, on collection ${source}, each with the filter and collation of its deleteDocuments call in the migration's migration.ts`;
  return `Operation ${id} copied documents into collection ${into} with an $out stage, and ${deletes}. ${writesStoppedUnlessUnsureText(copy, one)}, before you run the command again, ${finish}: the copy has no check, so it runs again, and it would add the documents still in collection ${source} to collection ${into} a second time. Do not delete documents from collection ${into} instead. If the command was already run again before the ${one ? 'delete' : 'deletes'} finished, collection ${into} holds some of the moved documents two or more times, under the same _id. ${duplicatesText(into, databaseName)}`;
}

/** `running` when the drop was running when the apply stopped, so it may or may not have dropped the source. */
function undroppedText(
  copy: UnionCopy,
  dropId: string,
  running: boolean,
  databaseName: string,
): string {
  const { id, into, source } = copy;
  const drop = running
    ? `was running when the apply stopped and may not have finished. If collection ${source} is gone, run the command again. ${writesStoppedUnlessUnsureText(copy, true)}, before you run the command again, delete the documents of collection ${source} or drop it yourself`
    : `has not run. ${writesStoppedUnlessUnsureText(copy, true)}, before you run the command again, delete the documents of collection ${source} or drop it yourself`;
  return `Operation ${id} copied the documents of collection ${source} into collection ${into} with an $out stage, and operation ${dropId}, which drops collection ${source}, ${drop}: the copy has no check, so it runs again, and it would add the documents of collection ${source} to collection ${into} a second time. Do not delete documents from collection ${into} instead. If the command was already run again before collection ${source} was dropped, its documents are in collection ${into} more than once: each of them is there two or more times, under the same _id. ${duplicatesText(into, databaseName)}`;
}

/**
 * The advice for a data transform whose aggregate writes into `target` and threw while
 * it ran, when it is not a copy the planner prints, so the runner cannot tell what it read or what
 * a re-run does: it may have finished, and the user settles the collections by hand.
 */
export function unrecognisedCopyText(
  id: string,
  target: {
    readonly stage: '$out' | '$merge';
    readonly database: string | undefined;
    readonly name: string;
  },
  checked: boolean,
  databaseName: string,
): string {
  const { stage, database, name: into } = target;
  const databases = [databaseName, ...(database === undefined ? [] : [database])];
  const rerun = checked
    ? "unless the operation's check shows it already ran, the run copies the documents again"
    : 'the run would copy the documents again';
  return `Operation ${id} writes into collection ${into} with an aggregate that ends in ${stage}, and the error does not show whether it finished. Before you do anything else, ${copyEndedText(into, databases, stage)} Then compare the documents of collection ${into}, not their number, with those of the collections the operation reads, and settle which each should keep. ${neverEmptyText(`the comparison shows that collection ${into} holds every document it should`)} Do not run the command again until you have settled that: ${rerun}.`;
}

/**
 * The advice for the move the planner prints into a collection that is not time-series, when the
 * server never answered: its `$merge` matches by `_id`, so a run after the first copy has ended is
 * safe, but a first copy that ends later can undo what was written since.
 */
export function interruptedMergeMoveText(id: string, into: string, databaseName: string): string {
  return `Operation ${id} copies documents into collection ${into} with an aggregate that ends in $merge, and the error does not show whether it finished. Before you run the command again, ${copyEndedText(into, [databaseName], '$merge', false)} Then run the command again: the copy matches documents by _id, so it adds none a second time.`;
}

/**
 * The advice for a copy that was running when the apply stopped, when the runner has no counts
 * that can show whether it finished: the user settles it by hand.
 */
function uncountedCopyText(copy: UnionCopy, databaseName: string): string {
  const { id, into, source } = copy;
  return `Operation ${id} was copying ${copy.filters.length === 0 ? 'the documents' : 'documents'} of collection ${source} into collection ${into} with an $out stage when the apply stopped. The error does not show whether the copy finished, and the runner has no count of the documents from before it that could show it. Before you do anything else, ${copyEndedText(into, [databaseName])} Then ${settleByHandText(copy)}`;
}

/**
 * The advice for a copy that was running when the apply stopped, from the counts read before it:
 * how to tell from the target's count whether it finished, and what to do in each case.
 */
function interruptedCopyText(
  copy: UnionCopy,
  removalIds: readonly string[],
  counts: CopyCounts,
  databaseName: string,
): string {
  const { id, into, source } = copy;
  const whole = copy.filters.length === 0;
  const stopped = `Operation ${id} was copying ${whole ? 'the documents' : 'documents'} of collection ${source} into collection ${into} with an $out stage when the apply stopped.`;
  if (counts.selected === 0) {
    return `${stopped} Collection ${source} held no document for it to copy when it started. Before you run the command again, ${copyEndedText(into, [databaseName])} Then, if ${UNCHANGED}, run the command again as it is. If you cannot be sure of that, ${settleByHandText(copy)}`;
  }
  const one = removalIds.length === 1;
  const removals = whole
    ? `Operation ${removalIds[0]}, which drops collection ${source}, has not run`
    : one
      ? `Operation ${removalIds[0]}, which deletes them from collection ${source}, has not run`
      : `Operations ${joinedList(removalIds)}, which delete them from collection ${source}, have not run`;
  const finish = whole
    ? `delete the documents of collection ${source} or drop it yourself`
    : one
      ? `run that delete yourself, on collection ${source} with the filter and collation of its deleteDocuments call in the migration's migration.ts`
      : `run those deletes yourself, on collection ${source}, each with the filter and collation of its deleteDocuments call in the migration's migration.ts`;
  return `${stopped} The error does not show whether the copy finished. ${removals}. Before the copy, collection ${into} held ${documentsText(counts.target)}, and the copy was to add ${documentsText(counts.selected)} of collection ${source}. To tell whether it finished, ${copyEndedText(into, [databaseName])} Then count the documents of collection ${into} that a majority of the replica set has written, which a failover cannot roll back, for example with ${collectionInShell(databaseName, into)}.countDocuments({}, { readConcern: { level: "majority" }, readPreference: "primary" }) in mongosh. ${neverEmptyText('the count shows that the copy finished')} The count shows this only if ${UNCHANGED}. If you cannot be sure of that, ${settleByHandText(copy)} If it holds ${counts.target + counts.selected}, and ${UNCHANGED}, the copy finished. Before you run the command again, ${finish}. The copy has no check, so it runs again, and it would add ${whole ? 'the documents of' : 'the documents still in'} collection ${source} to collection ${into} a second time. Do not delete documents from collection ${into} instead. If it holds ${counts.target}, and ${UNCHANGED}, the copy most likely did not finish, but a majority count can lag behind the copy's last writes: wait a moment and count again. If it still holds ${counts.target}, delete nothing, and run the command again as it is. Even then the copy may have finished, and the run then adds ${whole ? 'the documents of' : 'the documents it selects in'} collection ${source} to collection ${into} a second time: the query below finds them. If it holds any other number, something else wrote to or deleted from collection ${into}, or the command was already run again: ${settleByHandText(copy)} If the command was already run again after the copy finished, collection ${into} holds some of the moved documents two or more times, under the same _id. ${duplicatesText(into, databaseName)}`;
}

/**
 * What to do before a re-run about a copy the planner prints for a move into a time-series
 * collection, when the apply stopped after it, or while it ran, and before the delete or the drop
 * that follows it finished. The copy has no check, so a re-run adds the documents still in its
 * source a second time. For a copy that was running when the apply stopped, the counts read before
 * it started show whether it finished; without them the user settles it by hand. Any other copy
 * gets no text: the runner cannot tell what its re-run does.
 */
export function outCopyRerunText(
  progress: Readonly<ApplyProgress>,
  databaseName: string,
): string | undefined {
  const { operations, finished, inFlight, copyCounts } = progress;
  const texts = operationsThatMayHaveRun(progress).flatMap((operation, index) => {
    const copy = unionCopyOf(operation);
    if (copy === undefined) return [];
    const pending = (removalsOf(operations, index, copy) ?? []).filter(
      (removalIndex) => removalIndex >= finished,
    );
    const ids = pending.flatMap((removalIndex) => operations[removalIndex]?.id ?? []);
    const [first] = ids;
    if (first === undefined) return [];
    if (index === finished) {
      return [
        copyCounts === undefined
          ? uncountedCopyText(copy, databaseName)
          : interruptedCopyText(copy, ids, copyCounts, databaseName),
      ];
    }
    return [
      copy.filters.length === 0
        ? undroppedText(copy, first, inFlight && pending[0] === finished, databaseName)
        : unfinishedDeleteText(copy, ids, databaseName),
    ];
  });
  return texts.length === 0 ? undefined : texts.join(' ');
}
