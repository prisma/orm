import type { AnyExpression } from '@internal/sql-relational-core/ast';

const variantFilters = new WeakSet<AnyExpression>();

/** Records `filter` as the discriminator filter `variant()` adds, which the contract implies, apart from the caller's own `where()` filters. */
export function markVariantFilter<F extends AnyExpression>(filter: F): F {
  variantFilters.add(filter);
  return filter;
}

/** The filters the caller added with `where()` and the like, without a variant's discriminator filter. */
export function callerFilters(filters: readonly AnyExpression[]): readonly AnyExpression[] {
  return filters.filter((filter) => !variantFilters.has(filter));
}
