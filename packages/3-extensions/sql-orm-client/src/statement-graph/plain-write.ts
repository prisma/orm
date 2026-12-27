import type { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { InsertAst, UpdateAst } from '@internal/sql-relational-core/ast';
import { hasContractCapability } from '../collection-contract';
import { consumeCollectionRows, type DescribeCollectionRowsOptions } from '../collection-dispatch';
import {
  insertAst,
  projectTableColumns,
  returningProjection,
  updateAst,
} from '../mutation-statements';
import { buildOrmQueryPlan, deriveParamsFromAst } from '../query-plan-meta';
import { queryPlanRows } from '../query-plan-rows';
import type { ParsedMutationInput } from '../relation-mutations';
import type { CallContext } from '../types';
import { namedRowOf, requireIdentityColumns } from './collection-graphs';
import { skipsLookupOfUpdateFirst } from './skipped-steps';
import { createRowOf, modelOf, updateValuesOf } from './storage-rows';

type Collection = DescribeCollectionRowsOptions;

function writesOneTable({ context, state }: Collection): boolean {
  return (
    state.variantValue === undefined &&
    state.tables.variants.size === 0 &&
    state.includes.length === 0 &&
    hasContractCapability(context.contract, 'db.returning')
  );
}

export function plainUpdate(
  collection: Collection,
  data: Readonly<Record<string, unknown>>,
): UpdateAst | undefined {
  const { context, state } = collection;
  if (!writesOneTable(collection)) return undefined;
  const named = namedRowOf(collection);
  if (!skipsLookupOfUpdateFirst(context.contract, state, named.byUniqueKey)) return undefined;
  const { base } = updateValuesOf(collection, data);
  if (Object.keys(base).length === 0) return undefined;
  requireIdentityColumns(collection, 'updateFirst()');
  return updateAst(context.contract, state.tables, base, named.where);
}

export function plainCreate(
  collection: Collection,
  { scalarData, relationMutations, variantRelationMutations }: ParsedMutationInput,
): InsertAst | undefined {
  const { context, state } = collection;
  if (
    !writesOneTable(collection) ||
    state.filters.length > 0 ||
    relationMutations.length > 0 ||
    variantRelationMutations.length > 0
  ) {
    return undefined;
  }
  const row = createRowOf(
    context,
    modelOf(collection),
    undefined,
    scalarData,
    undefined,
    'create',
    [],
  );
  return insertAst(context.contract, state.tables.root, [row], undefined);
}

export function runPlainWrite<Row>(
  collection: Collection,
  ast: InsertAst | UpdateAst,
  { runtime }: CallContext<Collection['context']['contract']>,
): AsyncIterableResult<Row> {
  const { context, modelName, state } = collection;
  const { contract } = context;
  const { root } = state.tables;
  const returned = ast.withReturning(
    state.selectedFields === undefined
      ? returningProjection(contract, modelName, root, undefined)
      : projectTableColumns(contract, root, state.selectedFields),
  );
  const plan = buildOrmQueryPlan<Record<string, unknown>>(
    contract,
    returned,
    deriveParamsFromAst(returned).params,
  );
  return consumeCollectionRows<Row>(collection, queryPlanRows(runtime, plan));
}
