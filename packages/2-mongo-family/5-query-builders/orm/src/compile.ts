import type { ContractField, ContractModel, PlanMeta } from '@internal/contract/types';
import {
  type MongoContract,
  type MongoModelStorage,
  ownFieldStoredAs,
} from '@internal/mongo-contract';
import type {
  MongoAggExpr,
  MongoFieldShape,
  MongoFilterExpr,
  MongoPipelineStage,
  MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import {
  AggregateCommand,
  MongoAggCond,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggMap,
  MongoAggOperator,
  MongoAndExpr,
  MongoExprFilter,
  MongoFieldFilter,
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
 * An included document is decoded through the related model's codecs, like the root document. A to-one include with no related document reads as `null`, or fails the read if the relation is required.
 */
function includeShape(
  include: MongoIncludeExpr,
  contract: Pick<MongoContract, 'storage' | 'defaultControlPolicy'>,
): MongoFieldShape {
  const collection = include.from;
  const target = contractModelToMongoResultShape(include.targetModel, { contract, collection });
  const fields = target.kind === 'document' ? target.fields : {};
  return isToOne(include)
    ? {
        kind: 'document',
        nullable: include.requiredRelation === undefined,
        fields,
        collection,
        ...ifDefined('requiredRelation', include.requiredRelation),
      }
    : {
        kind: 'array',
        nullable: false,
        element: { kind: 'document', nullable: false, fields, collection },
      };
}

function fieldStoredAs(
  model: ContractModel<MongoModelStorage>,
  storedName: string,
): ContractField | undefined {
  const name = ownFieldStoredAs(model, storedName);
  return name === undefined ? undefined : model.fields[name];
}

const ROOT_KEY = 'root_key';
const NULL = MongoAggLiteral.of(null);

/** `expr` when it is an array, otherwise an array of its one value, where a missing value is null. */
function asList(expr: MongoAggExpr): MongoAggExpr {
  return MongoAggCond.of(
    MongoAggOperator.of('$isArray', [expr]),
    expr,
    MongoAggMap.of(MongoAggLiteral.of([0]), MongoAggOperator.of('$ifNull', [expr, NULL]), 'item'),
  );
}

/** `$lookup` joins a null or missing key, and an empty list, to every null or missing key. A foreign list can hold a null beside the key that matched, so there the two keys must share a value that is not null. */
function nonNullKeyMatched(foreignField: string, foreignIsList: boolean): MongoFilterExpr {
  if (!foreignIsList) return MongoFieldFilter.neq(foreignField, null);
  const shared = MongoAggOperator.of('$setIntersection', [
    asList(MongoAggFieldRef.of(`$${ROOT_KEY}`)),
    asList(MongoAggFieldRef.of(foreignField)),
  ]);
  const sharedValues = MongoAggOperator.of('$setDifference', [shared, MongoAggLiteral.of([null])]);
  return MongoExprFilter.of(MongoAggOperator.of('$ne', [sharedValues, MongoAggLiteral.of([])]));
}

function compileLookup(
  include: MongoIncludeExpr,
  model: ContractModel<MongoModelStorage>,
): MongoLookupStage {
  const { from, localField, foreignField, alias, targetModel, variantFilter } = include;
  const localIsList = Boolean(fieldStoredAs(model, localField)?.many);
  const foreignIsList = Boolean(fieldStoredAs(targetModel, foreignField)?.many);
  const keyCanBeNull = localField !== '_id' && foreignField !== '_id';
  const matchesOneAtMost = foreignField === '_id' && !localIsList;

  const pipeline: MongoPipelineStage[] = [];
  if (variantFilter !== undefined) pipeline.push(new MongoMatchStage(variantFilter));
  if (keyCanBeNull) {
    pipeline.push(new MongoMatchStage(nonNullKeyMatched(foreignField, foreignIsList)));
  }
  if (isToOne(include) && !matchesOneAtMost) pipeline.push(new MongoLimitStage(1));

  return new MongoLookupStage({
    from,
    localField,
    foreignField,
    as: alias,
    ...(pipeline.length === 0 ? {} : { pipeline }),
    ...(keyCanBeNull && foreignIsList
      ? { let_: { [ROOT_KEY]: MongoAggFieldRef.of(localField) } }
      : {}),
  });
}

function compileIncludes(
  includes: readonly MongoIncludeExpr[],
  model: ContractModel<MongoModelStorage>,
): MongoPipelineStage[] {
  const stages: MongoPipelineStage[] = [];

  for (const inc of includes) {
    stages.push(compileLookup(inc, model));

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
  contract: Pick<MongoContract, 'storage' | 'defaultControlPolicy'>,
): MongoQueryPlan<Record<string, unknown>> {
  const stages: MongoPipelineStage[] = [];

  const singleFilter = state.filters.length === 1 ? state.filters[0] : undefined;
  if (singleFilter) {
    stages.push(new MongoMatchStage(singleFilter));
  } else if (state.filters.length > 1) {
    stages.push(new MongoMatchStage(MongoAndExpr.of([...state.filters])));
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

  stages.push(...compileIncludes(state.includes, model));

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
    contract,
    collection,
  });

  return { collection, command, meta, resultShape };
}
