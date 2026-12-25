import { type MongoQueryPlan, RawAggregateCommand } from '@internal/mongo-query-ast/execution';

/** The collection a raw aggregate's `$merge` or `$out` stage writes into, with its database when the stage names one. */
export interface CopyTarget {
  readonly stage: '$merge' | '$out';
  readonly collection: string;
  readonly database: string | undefined;
}

function namespaceTarget(stage: CopyTarget['stage'], into: unknown): CopyTarget | undefined {
  if (typeof into === 'string') return { stage, collection: into, database: undefined };
  if (typeof into !== 'object' || into === null) return undefined;
  const coll: unknown = Reflect.get(into, 'coll');
  const db: unknown = Reflect.get(into, 'db');
  return typeof coll === 'string'
    ? { stage, collection: coll, database: typeof db === 'string' ? db : undefined }
    : undefined;
}

export function copyTargetOf(plan: MongoQueryPlan): CopyTarget | undefined {
  if (!(plan.command instanceof RawAggregateCommand)) return undefined;
  for (const stage of plan.command.pipeline) {
    const merge: unknown = Reflect.get(stage, '$merge');
    if (merge !== undefined) {
      return namespaceTarget(
        '$merge',
        typeof merge === 'object' && merge !== null && Object.hasOwn(merge, 'into')
          ? Reflect.get(merge, 'into')
          : merge,
      );
    }
    const out: unknown = Reflect.get(stage, '$out');
    if (out !== undefined) return namespaceTarget('$out', out);
  }
  return undefined;
}
