import { canonicalize } from '@internal/mongo-contract';
import {
  type AnyMongoMigrationOperation,
  DropCollectionCommand,
  isMongoDmlOperation,
} from '@internal/mongo-query-ast/control';
import { RawAggregateCommand, RawDeleteManyCommand } from '@internal/mongo-query-ast/execution';
import type { ApplyProgress } from './mongo-apply-progress';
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

function duplicatesText(into: string): string {
  return `To find them, group collection ${into} by _id and keep each _id that appears more than once, for example with db.getCollection(${JSON.stringify(into)}).aggregate([{ $group: { _id: '$_id', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]) in mongosh.`;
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
  return `delete nothing from either collection, and do not run the command again, until you have compared collections ${into} and ${source} by hand and settled which documents each should keep: only you can tell which of their documents are which. ${rerun}, so before you run it, ${copy.filters.length === 0 ? `leave in collection ${source} only the documents that collection ${into} does not hold yet` : `leave in collection ${source} every document the copy does not select, and of those it selects only the ones that collection ${into} does not hold yet`}.`;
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

function unfinishedDeleteText(copy: UnionCopy, deleteIds: readonly string[]): string {
  const { id, into, source } = copy;
  const one = deleteIds.length === 1;
  const deletes = one
    ? `operation ${deleteIds[0]}, which deletes them from collection ${source}, has not finished`
    : `operations ${joinedList(deleteIds)}, which delete them from collection ${source}, have not finished`;
  const finish = one
    ? `finish that delete yourself, on collection ${source} with the filter and collation of its deleteDocuments call in the migration's migration.ts`
    : `finish those deletes yourself, on collection ${source}, each with the filter and collation of its deleteDocuments call in the migration's migration.ts`;
  return `Operation ${id} copied documents into collection ${into} with an $out stage, and ${deletes}. ${writesStoppedUnlessUnsureText(copy, one)}, before you run the command again, ${finish}: the copy has no check, so it runs again, and it would add the documents still in collection ${source} to collection ${into} a second time. Do not delete documents from collection ${into} instead. If the command was already run again before the ${one ? 'delete' : 'deletes'} finished, collection ${into} holds some of the moved documents two or more times, under the same _id. ${duplicatesText(into)}`;
}

/** `running` when the drop was running when the apply stopped, so it may or may not have dropped the source. */
function undroppedText(copy: UnionCopy, dropId: string, running: boolean): string {
  const { id, into, source } = copy;
  const drop = running
    ? `was running when the apply stopped and may not have finished. If collection ${source} is gone, run the command again. ${writesStoppedUnlessUnsureText(copy, true)}, before you run the command again, delete the documents of collection ${source} or drop it yourself`
    : `has not run. ${writesStoppedUnlessUnsureText(copy, true)}, before you run the command again, delete the documents of collection ${source} or drop it yourself`;
  return `Operation ${id} copied the documents of collection ${source} into collection ${into} with an $out stage, and operation ${dropId}, which drops collection ${source}, ${drop}: the copy has no check, so it runs again, and it would add the documents of collection ${source} to collection ${into} a second time. Do not delete documents from collection ${into} instead. If the command was already run again before collection ${source} was dropped, its documents are in collection ${into} more than once: each of them is there two or more times, under the same _id. ${duplicatesText(into)}`;
}

/** The operations after the copy at `index` that remove what it took from its source and have not finished. */
export function pendingRemovals(
  { operations, finished }: Readonly<ApplyProgress>,
  index: number,
  copy: UnionCopy,
): readonly { readonly index: number; readonly id: string }[] {
  return (removalsOf(operations, index, copy) ?? []).flatMap((removalIndex) => {
    const id = operations[removalIndex]?.id;
    return removalIndex < finished || id === undefined ? [] : [{ index: removalIndex, id }];
  });
}

/**
 * What to do before a re-run about a copy the planner prints for a move into a time-series
 * collection, when it finished and the delete or the drop that follows it did not. The copy has no
 * check, so a re-run adds the documents still in its source a second time. A copy that was running
 * when the apply stopped gets no text here: see `interruptedCopyFacts`.
 */
export function outCopyRerunText(progress: Readonly<ApplyProgress>): string | undefined {
  const { operations, finished, inFlight } = progress;
  const texts = operations.slice(0, finished).flatMap((operation, index) => {
    const copy = unionCopyOf(operation);
    if (copy === undefined) return [];
    const pending = pendingRemovals(progress, index, copy);
    const [first] = pending;
    if (first === undefined) return [];
    return [
      copy.filters.length === 0
        ? undroppedText(copy, first.id, inFlight && first.index === finished)
        : unfinishedDeleteText(
            copy,
            pending.map(({ id }) => id),
          ),
    ];
  });
  return texts.length === 0 ? undefined : texts.join(' ');
}
