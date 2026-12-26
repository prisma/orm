import { type MongoQueryPlan, RawAggregateCommand } from '@internal/mongo-query-ast/execution';

/** The collection an aggregate's `$merge` or `$out` stage writes into, with its database when the stage names one. */
export interface CopyTarget {
  readonly stage: '$merge' | '$out';
  readonly collection: string;
  readonly database: string | undefined;
}

function fieldOf(value: unknown, field: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
}

function namespaceTarget(stage: CopyTarget['stage'], into: unknown): CopyTarget | undefined {
  if (typeof into === 'string') return { stage, collection: into, database: undefined };
  const collection = fieldOf(into, 'coll');
  const database = fieldOf(into, 'db');
  return typeof collection === 'string'
    ? { stage, collection, database: typeof database === 'string' ? database : undefined }
    : undefined;
}

function targetOfStage(stage: unknown): CopyTarget | undefined {
  const kind = fieldOf(stage, 'kind');
  if (kind === 'merge') return namespaceTarget('$merge', fieldOf(stage, 'into'));
  if (kind === 'out') {
    return namespaceTarget('$out', {
      coll: fieldOf(stage, 'collection'),
      db: fieldOf(stage, 'db'),
    });
  }
  const merge = fieldOf(stage, '$merge');
  if (merge !== undefined) return namespaceTarget('$merge', fieldOf(merge, 'into') ?? merge);
  return namespaceTarget('$out', fieldOf(stage, '$out'));
}

/** What an aggregate copies into, whether its stages are typed or raw, and whether `command` is the command itself or what `ops.json` holds of it. */
export function copyTargetOfCommand(command: unknown): CopyTarget | undefined {
  const pipeline = fieldOf(command, 'pipeline');
  if (!Array.isArray(pipeline)) return undefined;
  const stages: readonly unknown[] = pipeline;
  return stages.map(targetOfStage).find((target) => target !== undefined);
}

/** What a raw aggregate copies into. */
export function copyTargetOf(plan: MongoQueryPlan): CopyTarget | undefined {
  return plan.command instanceof RawAggregateCommand
    ? copyTargetOfCommand(plan.command)
    : undefined;
}

/** Whether the copy writes into `collection` of `database`. An unknown database counts as another one than the copy names. */
export function copiesInto(
  target: CopyTarget | undefined,
  collection: string,
  database: string | undefined,
): boolean {
  return (
    target?.collection === collection &&
    (target.database === undefined || target.database === database)
  );
}

/** Commands that only read, unless they copy into a collection. */
const AGGREGATES: ReadonlySet<unknown> = new Set(['aggregate', 'rawAggregate']);

/** Commands that make, name, change or drop a collection, and change none of its documents. */
const STRUCTURE: ReadonlySet<unknown> = new Set([
  'createCollection',
  'dropCollection',
  'renameCollection',
  'createIndex',
  'dropIndex',
  'collMod',
]);

/** Whether a command of this `kind` makes, names, changes or drops a collection, and changes none of its documents. */
export const changesStructure = (kind: unknown): boolean => STRUCTURE.has(kind);

/** Whether `command` leaves nothing of `collection` in `database`: a drop, or a `$out` that replaces it. A rename onto an existing collection does not: MongoDB refuses it, since no operation can set `dropTarget`. */
export function endsCollection(
  command: unknown,
  collection: string,
  database: string | undefined,
): boolean {
  if (fieldOf(command, 'kind') === 'dropCollection') {
    return fieldOf(command, 'collection') === collection;
  }
  const target = copyTargetOfCommand(command);
  return target?.stage === '$out' && copiesInto(target, collection, database);
}

/** Whether `command` may write, change or delete documents of `collection` in `database`, other than by dropping it. */
export function writesDocumentsOf(
  command: unknown,
  collection: string,
  database: string | undefined,
): boolean {
  if (copiesInto(copyTargetOfCommand(command), collection, database)) return true;
  const kind = fieldOf(command, 'kind');
  if (AGGREGATES.has(kind) || STRUCTURE.has(kind)) return false;
  return fieldOf(command, 'collection') === collection;
}

/** The collections a pipeline reads besides the one it runs on, also in the pipelines inside its stages. */
function collectionsReadBy(pipeline: unknown): readonly string[] {
  if (!Array.isArray(pipeline)) return [];
  const stages: readonly unknown[] = pipeline;
  return stages.flatMap((stage) => {
    const union = fieldOf(stage, '$unionWith');
    const lookup = fieldOf(stage, '$lookup');
    const kind = fieldOf(stage, 'kind');
    const named = [
      union,
      fieldOf(union, 'coll'),
      fieldOf(lookup, 'from'),
      fieldOf(fieldOf(stage, '$graphLookup'), 'from'),
      kind === 'unionWith' ? fieldOf(stage, 'collection') : undefined,
      kind === 'lookup' || kind === 'graphLookup' ? fieldOf(stage, 'from') : undefined,
    ].filter((name) => typeof name === 'string');
    const facets = [fieldOf(stage, '$facet'), fieldOf(stage, 'facets')].flatMap((facet) =>
      typeof facet === 'object' && facet !== null ? Object.values(facet) : [],
    );
    const inner = [
      fieldOf(union, 'pipeline'),
      fieldOf(lookup, 'pipeline'),
      fieldOf(stage, 'pipeline'),
      ...facets,
    ];
    return [...named, ...inner.flatMap(collectionsReadBy)];
  });
}

/** The collections whose documents an aggregate copies. */
export function sourcesOfCopy(command: unknown): readonly string[] {
  const collection = fieldOf(command, 'collection');
  return [
    ...new Set([
      ...(typeof collection === 'string' ? [collection] : []),
      ...collectionsReadBy(fieldOf(command, 'pipeline')),
    ]),
  ];
}

/** The collections whose documents an aggregate can write: the one it runs on, and those that a `$unionWith` adds. What a `$lookup` reads only goes into the documents of these. `undefined` when a `$unionWith` brings documents of its own, from no collection. */
export function suppliersOfCopy(command: unknown): readonly string[] | undefined {
  const pipeline = fieldOf(command, 'pipeline');
  const stages: readonly unknown[] = Array.isArray(pipeline) ? pipeline : [];
  const suppliers = [fieldOf(command, 'collection')].filter((name) => typeof name === 'string');
  for (const stage of stages) {
    const union = fieldOf(stage, 'kind') === 'unionWith' ? stage : fieldOf(stage, '$unionWith');
    if (union === undefined) continue;
    const collection =
      typeof union === 'string' ? union : (fieldOf(union, 'coll') ?? fieldOf(union, 'collection'));
    if (typeof collection !== 'string') return undefined;
    const added = suppliersOfCopy({ collection, pipeline: fieldOf(union, 'pipeline') });
    if (added === undefined) return undefined;
    suppliers.push(...added);
  }
  return [...new Set(suppliers)];
}

/** Stages that write every document they read under the `_id` it has. */
const KEEPS_ID = new Set(['$match', '$set', '$addFields', '$unset']);

function keepsId(stage: unknown): boolean {
  if (typeof stage !== 'object' || stage === null) return false;
  return Object.entries(stage).every(([operator, fields]) => {
    if (!KEEPS_ID.has(operator)) return false;
    if (operator === '$match') return true;
    const names: readonly unknown[] =
      typeof fields === 'string'
        ? [fields]
        : Array.isArray(fields)
          ? fields
          : Object.keys(Object(fields));
    return !names.some((name) => name === '_id' || String(name).startsWith('_id.'));
  });
}

/** What `$merge` does with a document the target has, so that the source's values win. */
const SOURCE_WINS: ReadonlySet<unknown> = new Set([undefined, 'merge', 'replace']);

/** Whether a raw `$merge` into another collection writes each document under the `_id` it has in the source, with the source's values. Running it again then adds what is missing or newer and doubles nothing, as for the move that the planner prints. */
export function keepsIdAndSourceWins(command: unknown): boolean {
  const target = copyTargetOfCommand(command);
  const pipeline = fieldOf(command, 'pipeline');
  if (target?.stage !== '$merge' || !Array.isArray(pipeline)) return false;
  const stages: readonly unknown[] = pipeline;
  const merge = fieldOf(stages.at(-1), '$merge');
  const on = fieldOf(merge, 'on');
  return (
    merge !== undefined &&
    (on === undefined || on === '_id') &&
    SOURCE_WINS.has(fieldOf(merge, 'whenMatched')) &&
    fieldOf(merge, 'whenNotMatched') === undefined &&
    fieldOf(command, 'collection') !== target.collection &&
    stages.slice(0, -1).every(keepsId)
  );
}

/** The documents of a source that a copy selects: those `filter` matches, compared by `collation`, or all when it is `undefined`. */
export interface Selection {
  readonly filter?: Record<string, unknown> | undefined;
  readonly collation?: RawAggregateCommand['collation'];
}

/** What a raw copy selects of `source`, by the `$match` at the start of the pipeline that reads it. Where the pipeline reads it in another way too, it may select every document. */
export function selectionOf(command: unknown, source: string): Selection {
  if (!(command instanceof RawAggregateCommand)) return {};
  const [first, ...rest] = command.pipeline;
  const filters: unknown[] = command.collection === source ? [fieldOf(first, '$match')] : [];
  const stages = command.collection === source ? rest : command.pipeline;
  for (const stage of stages) {
    const union = fieldOf(stage, '$unionWith');
    if (union !== undefined && fieldOf(union, 'coll') === source) {
      const pipeline = fieldOf(union, 'pipeline');
      const [start, ...inner]: unknown[] = Array.isArray(pipeline) ? pipeline : [];
      filters.push(
        collectionsReadBy(inner).includes(source) ? undefined : fieldOf(start, '$match'),
      );
    } else if (collectionsReadBy([stage]).includes(source)) {
      return {};
    }
  }
  const matches = filters.flatMap((filter) =>
    typeof filter === 'object' && filter !== null ? [{ ...filter }] : [],
  );
  if (matches.length === 0 || matches.length < filters.length) return {};
  return {
    filter: matches.length === 1 ? matches[0] : { $or: matches },
    collation: command.collation,
  };
}
