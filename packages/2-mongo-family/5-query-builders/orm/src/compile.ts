import type { ContractModel, PlanMeta } from '@internal/contract/types';
import type { MongoModelStorage } from '@internal/mongo-contract';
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
import {
  contractModelToMongoResultShape,
  type MongoShapeSource,
} from '@internal/mongo-query-builder';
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
  contract: MongoShapeSource['contract'],
): MongoFieldShape {
  const target = contractModelToMongoResultShape(include.targetModel, {
    modelName: include.targetModelName,
    source: { contract, collection: include.from },
  });
  const fields = target.kind === 'document' ? target.fields : {};
  const relation = { name: include.relationName, collection: include.from };
  return isToOne(include)
    ? { kind: 'document', nullable: true, fields, relation }
    : {
        kind: 'array',
        nullable: false,
        element: { kind: 'document', nullable: false, fields, relation },
      };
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

export function compileMongoQuery(
  collection: string,
  state: Omit<MongoCollectionState, 'variantFilter' | 'whereAll'>,
  storageHash: string,
  model: ContractModel<MongoModelStorage>,
  contract: MongoShapeSource['contract'],
  modelName: string,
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
      state.includes.map((inc) => [inc.alias, includeShape(inc, contract)]),
    ),
    modelName,
    source: { contract, collection },
  });

  return { collection, command, meta, resultShape };
}
