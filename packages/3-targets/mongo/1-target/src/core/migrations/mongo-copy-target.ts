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

const DELETES: ReadonlySet<unknown> = new Set([
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'rawDeleteOne',
  'rawDeleteMany',
  'rawFindOneAndDelete',
]);

/** Whether `command` drops a collection. */
export function isDrop(command: unknown): boolean {
  return fieldOf(command, 'kind') === 'dropCollection';
}

/** Whether `command` removes documents of `collection` in `database`: a drop, a delete, or a `$out` that replaces it. A rename onto an existing collection does not: MongoDB refuses it, since no operation can set `dropTarget`. */
export function removesDocumentsOf(
  command: unknown,
  collection: string,
  database: string | undefined,
): boolean {
  const kind = fieldOf(command, 'kind');
  if (isDrop(command) || DELETES.has(kind)) {
    return fieldOf(command, 'collection') === collection;
  }
  const target = copyTargetOfCommand(command);
  return target?.stage === '$out' && copiesInto(target, collection, database);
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

const REPEATABLE_MATCHES: ReadonlySet<unknown> = new Set([
  undefined,
  'merge',
  'replace',
  'keepExisting',
]);

/** Whether a raw `$merge` into another collection writes each document under the `_id` it has in the source, so that running it again adds what is missing and doubles nothing, as the move that the planner prints. */
export function isRepeatableMerge(command: unknown): boolean {
  const target = copyTargetOfCommand(command);
  const pipeline = fieldOf(command, 'pipeline');
  if (target?.stage !== '$merge' || !Array.isArray(pipeline)) return false;
  const stages: readonly unknown[] = pipeline;
  const merge = fieldOf(stages.at(-1), '$merge');
  const on = fieldOf(merge, 'on');
  return (
    merge !== undefined &&
    (on === undefined || on === '_id') &&
    REPEATABLE_MATCHES.has(fieldOf(merge, 'whenMatched')) &&
    fieldOf(merge, 'whenNotMatched') === undefined &&
    fieldOf(command, 'collection') !== target.collection &&
    stages.slice(0, -1).every(keepsId)
  );
}
