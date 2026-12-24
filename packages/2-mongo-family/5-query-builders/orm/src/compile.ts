import type { ContractModel, PlanMeta, StorageBase } from '@internal/contract/types';
import type { MongoContract, MongoModelStorage } from '@internal/mongo-contract';
import type {
  MongoFieldShape,
  MongoPipelineStage,
  MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import {
  AggregateCommand,
  MongoAndExpr,
  MongoLimitStage,
  MongoLookupStage,
  MongoMatchStage,
  MongoProjectStage,
  MongoSkipStage,
  MongoSortStage,
  MongoUnwindStage,
} from '@internal/mongo-query-ast/execution';
import { contractModelToMongoResultShape } from '@internal/mongo-query-builder';
import { ifDefined } from '@internal/utils/defined';
import type { MongoCollectionState, MongoIncludeExpr } from './collection-state';
import { keptStoredKeys, projectionOf } from './selection';

function isToOne(include: MongoIncludeExpr): boolean {
  return include.cardinality === 'N:1' || include.cardinality === '1:1';
}

/**
 * An included document is decoded through the related model's codecs, like the root document. A to-one include with no related document reads as `null`.
 */
function includeShape(
  include: MongoIncludeExpr,
  storage: Pick<StorageBase, 'namespaces'>,
  contract: MongoContract | undefined,
): MongoFieldShape {
  const target = contractModelToMongoResultShape(include.targetModel, {
    storage,
    ...ifDefined('contract', contract),
  });
  const documentShape: MongoFieldShape =
    target.kind === 'document'
      ? {
          kind: 'document',
          nullable: isToOne(include),
          fields: target.fields,
          ...ifDefined('variants', target.variants),
        }
      : { kind: 'document', nullable: isToOne(include), fields: {} };
  return isToOne(include)
    ? documentShape
    : { kind: 'array', nullable: false, element: { ...documentShape, nullable: false } };
}

function compileIncludes(includes: readonly MongoIncludeExpr[]): MongoPipelineStage[] {
  const stages: MongoPipelineStage[] = [];

  for (const inc of includes) {
    stages.push(
      new MongoLookupStage({
        from: inc.from,
        localField: inc.localField,
        foreignField: inc.foreignField,
        as: inc.alias,
      }),
    );

    if (isToOne(inc)) {
      stages.push(new MongoUnwindStage(`$${inc.alias}`, true));
    }
  }

  return stages;
}

/** Compiles a collection state and its model into a Mongo aggregate plan. With `contract`, the result shape carries each variant shape of a polymorphic model and of a polymorphic included target, so decoding picks the variant by discriminator value. */
export function compileMongoQuery(
  collection: string,
  state: Omit<MongoCollectionState, 'variantFilter' | 'whereAll'>,
  storageHash: string,
  model: ContractModel<MongoModelStorage>,
  storage: Pick<StorageBase, 'namespaces'>,
  contract?: MongoContract,
): MongoQueryPlan<Record<string, unknown>> {
  const stages: MongoPipelineStage[] = [];

  const singleFilter = state.filters.length === 1 ? state.filters[0] : undefined;
  if (singleFilter) {
    stages.push(new MongoMatchStage(singleFilter));
  } else if (state.filters.length > 1) {
    stages.push(new MongoMatchStage(MongoAndExpr.of([...state.filters])));
  }

  if (state.includes.length > 0) {
    stages.push(...compileIncludes(state.includes));
  }

  if (state.orderBy) {
    stages.push(new MongoSortStage(state.orderBy));
  }

  if (state.offset !== undefined) {
    stages.push(new MongoSkipStage(state.offset));
  }

  if (state.limit !== undefined) {
    stages.push(new MongoLimitStage(state.limit));
  }

  const kept = keptStoredKeys(state);
  if (kept !== undefined) {
    stages.push(new MongoProjectStage(projectionOf(kept)));
  }

  const meta: PlanMeta = {
    target: 'mongo',
    storageHash,
    lane: 'mongo-orm',
  };
  const command = new AggregateCommand(collection, stages);

  const resultShape = contractModelToMongoResultShape(model, {
    ...ifDefined('selection', kept === undefined ? undefined : [...kept]),
    includes: Object.fromEntries(
      state.includes.map((inc) => [inc.alias, includeShape(inc, storage, contract)]),
    ),
    storage,
    ...ifDefined('contract', contract),
  });

  return { collection, command, meta, resultShape };
}
