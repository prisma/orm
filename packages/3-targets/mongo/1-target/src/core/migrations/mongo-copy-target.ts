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
