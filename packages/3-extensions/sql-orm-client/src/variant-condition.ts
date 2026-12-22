import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { type AnyExpression, BinaryExpr } from '@internal/sql-relational-core/ast';
import { InvariantError } from '@internal/utils/invariant-error';
import { resolvePolymorphismInfo } from './collection-contract';
import type { AliasedTable } from './table-scope';
import type { CollectionState } from './types';
import { paramRefForStorageColumn } from './where-binding';

/** The condition that a row of the base model's table `root` is a row of the variant. */
export function variantCondition(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  root: AliasedTable,
  variantValue: string,
): AnyExpression {
  const polymorphism = resolvePolymorphismInfo(contract, namespaceId, modelName);
  if (polymorphism === undefined) {
    throw new InvariantError(`Model "${modelName}" has no variants to narrow it to`);
  }
  const { discriminatorColumn } = polymorphism;
  return BinaryExpr.eq(
    root.column(discriminatorColumn),
    paramRefForStorageColumn(contract, root.storage, discriminatorColumn, variantValue),
  );
}

/** The state of a collection narrowed to a variant, or the state itself without one. */
export function narrowedToVariant(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  state: CollectionState,
  variantValue: string | undefined,
): CollectionState {
  if (variantValue === undefined) return state;
  const condition = variantCondition(
    contract,
    namespaceId,
    modelName,
    state.tables.root,
    variantValue,
  );
  return {
    ...state,
    filters: [...state.filters, condition],
    variantValue,
    variantFilter: condition,
  };
}
