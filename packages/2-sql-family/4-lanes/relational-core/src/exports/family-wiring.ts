export { buildSqlAggregateDescriptorRegistry } from '../aggregate-descriptor-registry';
export type { SqlCodecInstanceContext } from '../ast/codec-types';
export type { PreparedExecuteRequest } from '../ast/driver-types';
export type { LockConflict, LockWaitRequest } from '../ast/locking';
export { lockIncompatible, lockWaitPolicyOf } from '../ast/locking';
export { readsDirectly, writesDirectly } from '../ast/sync-codec';
export {
  checkLimitOffset,
  collectTableSources,
  isAggregateFn,
  isOrderByDirection,
  isOrderByNulls,
  isQueryAst,
  isSharedColumns,
  isWhereExpr,
  refuseReservedResultColumn,
  sharedColumns,
} from '../ast/types';
export { isAggregateProjection } from '../ast/util';
export { codecRefForStorageColumn } from '../codec-ref-for-column';
export { createRawSql } from '../expression';
export { ExpressionImpl } from '../expression-impl';
export { createIndexReferences } from '../index-reference';
export {
  type ColumnNames,
  columnNamesOf,
  hasOwnQuery,
  type OwnQueryTarget,
  ownQuery,
  queryNamed,
} from '../query-named';
export { sharedGetter } from '../shared-getter';
