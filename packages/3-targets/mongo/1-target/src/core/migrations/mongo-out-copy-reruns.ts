import { canonicalize } from '@internal/mongo-contract';
import {
  type AnyMongoMigrationOperation,
  DropCollectionCommand,
  isMongoDmlOperation,
} from '@internal/mongo-query-ast/control';
import { RawAggregateCommand, RawDeleteManyCommand } from '@internal/mongo-query-ast/execution';
import type { ApplyProgress, CopyCounts } from './mongo-apply-progress';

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

/** A move into a time-series collection whose copy finished, and whose source is not emptied yet. */
export interface MovePendingRemoval {
  readonly operationId: string;
  readonly copy: UnionCopy;
  readonly counts: CopyCounts | undefined;
  readonly removals: readonly {
    readonly id: string;
    /** Whether the apply stopped while it ran, so it may have run in part or in full. */
    readonly started: boolean;
  }[];
}

/** `nextStarted` says whether the operation after the finished ones had started when the apply stopped. */
export function movesPendingRemoval(
  progress: Readonly<ApplyProgress>,
  nextStarted: boolean,
): readonly MovePendingRemoval[] {
  const { operations, finished, copyCounts } = progress;
  return operations.slice(0, finished).flatMap((operation, index) => {
    const copy = unionCopyOf(operation);
    if (copy === undefined) return [];
    const pending = pendingRemovals(progress, index, copy);
    if (pending.length === 0) return [];
    return [
      {
        operationId: operation.id,
        copy,
        counts: copyCounts.get(index),
        removals: pending.map((removal) => ({
          id: removal.id,
          started: nextStarted && removal.index === finished,
        })),
      },
    ];
  });
}

/** Whether the operation at `index` removes from its source what a move before it copied. */
export function emptiesSourceOfMove(
  operations: readonly AnyMongoMigrationOperation[],
  index: number,
): boolean {
  return operations.slice(0, index).some((operation, copyIndex) => {
    const copy = unionCopyOf(operation);
    return copy !== undefined && removalsOf(operations, copyIndex, copy)?.includes(index);
  });
}
