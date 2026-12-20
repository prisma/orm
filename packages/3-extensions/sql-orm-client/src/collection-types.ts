import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { CollectionTypeState, DefaultModelRow } from './types';

export declare const RowType: unique symbol;

export declare const TypeState: unique symbol;

/** Something that yields values of type `Row`: a collection, whose row includes the relations and values `include` adds, or an include scalar or combine, which yields one value per parent row. */
export interface HasRow<Row = unknown> {
  readonly [RowType]: Row;
}

/** A collection whose type state is `State`. */
export interface HasTypeState<State = CollectionTypeState> {
  readonly [TypeState]: State;
}

export declare const FilterApplied: unique symbol;

/** What a method that writes to every matching row needs. Its name is what the compile error prints on a collection with no filter. */
export interface CallWhereOrEveryRowFirst extends HasTypeState<{ readonly hasWhere: true }> {}

/** The fact that the chain has said which rows a write covers, with a filter or with `everyRow()`: the type-state flag `hasWhere` is `true`. `Filtered<C>` adds it. A write on a collection without it is refused with an error that names `CallWhereOrEveryRowFirst`. */
export interface HasWhere extends HasTypeState<{ readonly hasWhere: true }> {
  readonly [FilterApplied]?: true;
}

/** What `everyRow` needs: a collection that is not known to be filtered, with no variant selected. */
export interface HasNoFilter
  extends HasTypeState<{
    readonly hasWhere: boolean;
    readonly variantValue: undefined | 'variant() adds a filter; call everyRow() before variant()';
  }> {
  readonly [FilterApplied]?: 'this collection already has a filter; remove everyRow()';
}

/** The fact that an order has been applied: the type-state flag `hasOrderBy` is `true`. Write `Ordered<C>` for an ordered collection; error messages print `HasOrderBy`. */
export interface HasOrderBy extends HasTypeState<{ readonly hasOrderBy: true }> {}

/** The fact that no variant has been selected: the type-state field `variantValue` is `undefined`. `variant()` needs it; error messages print `HasNoVariant`. */
export interface HasNoVariant extends HasTypeState<{ readonly variantValue: undefined }> {}

export declare const UniqueFilter: unique symbol;

export interface HasUniqueFilter extends HasTypeState<{ readonly uniqueFilter: true }> {
  readonly [UniqueFilter]: true;
}

export interface HasNoUniqueFilter
  extends HasTypeState<{ readonly hasWhere: boolean; readonly uniqueFilter?: never }> {
  readonly [UniqueFilter]?: never;
}

export type WithoutUniqueFilter<Self> = [Self] extends [
  HasTypeState<{ readonly uniqueFilter: true }>,
]
  ? never
  : unknown;

/** A collection whose chain has said which rows a write covers, with a filter or with `everyRow()`: `C & HasWhere`. */
export type Filtered<C> = C & HasWhere;

export type UniquelyFiltered<C> = C & HasWhere & HasUniqueFilter;

/** A collection with an order applied: `C & HasOrderBy`. */
export type Ordered<C> = C & HasOrderBy;

/** A collection whose rows also have the fields of `Added`, such as an included relation. */
export type Including<C extends HasRow, Added> = C & HasRow<CollectionRowOf<C> & Added>;

/** A query fragment: a function from one collection to another. `collection.with(fragment)` runs it. A fragment that only adds conditions is also called a scope. */
export type QueryFragment<In, Out> = (collection: In) => Out;

/** What a fragment made by `collection.fragment` accepts: a collection of the model, in the same namespace when the fragment's collection names one, whose rows have every field of the model and that is not narrowed to a variant. */
export type ModelFragmentReceiver<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> = HasRow<DefaultModelRow<TContract, ModelName, NsId>> &
  HasTypeState<
    [NsId] extends [never]
      ? { readonly variantValue: undefined }
      : { readonly variantValue: undefined; readonly nsId: NsId }
  > & { readonly modelName: ModelName };

/** The type state of a collection. */
export type CollectionTypeStateOf<C extends HasTypeState> = C[typeof TypeState];

/** The rows a collection produces, as one object type. Declarations print it by this name, so it never names `RowType`. */
export type CollectionRowOf<C extends HasRow> = C[typeof RowType] extends infer Row extends
  C[typeof RowType]
  ? { [K in keyof Row]: Row[K] }
  : never;
