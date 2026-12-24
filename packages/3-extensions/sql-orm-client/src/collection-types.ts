import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { CollectionFieldsRow, CollectionTypeState } from './types';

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

/** What a method that writes to every matching row needs. Its name is what the compile error prints on a collection with no filter: filter it, or write `where(all())` to write every row. */
export interface CallWhereFirstOrPassAllToWhereForEveryRow
  extends HasTypeState<{ readonly hasWhere: true }> {}

/** The fact that a filter has been applied, which may be `where(all())`: the type-state flag `hasWhere` is `true`. Write `Filtered<C>` for a filtered collection. */
export interface HasWhere extends HasTypeState<{ readonly hasWhere: true }> {}

/** The fact that an order has been applied: the type-state flag `hasOrderBy` is `true`. Write `Ordered<C>` for an ordered collection; error messages print `HasOrderBy`. */
export interface HasOrderBy extends HasTypeState<{ readonly hasOrderBy: true }> {}

/** The fact that no variant has been selected: the type-state field `variantValue` is `undefined`. `variant()` needs it; error messages print `HasNoVariant`. */
export interface HasNoVariant extends HasTypeState<{ readonly variantValue: undefined }> {}

export declare const SourceKind: unique symbol;

/** What a method that writes needs: a model that is not read from a database view. Its name is what the compile error prints on a model that is. */
export interface ModelNotReadFromAView {
  readonly [SourceKind]?: 'table' | undefined;
}

/** The `this` of a method that writes: a collection whose model isn't read from a view, or `Detached`, which is what a method has that is passed on as a function. */
export type WritesToAModel<Detached> = Detached | (object & ModelNotReadFromAView);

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

/** A collection with a filter applied: `C & HasWhere`. */
export type Filtered<C> = C & HasWhere;

export type UniquelyFiltered<C> = C & HasWhere & HasUniqueFilter;

/** A collection with an order applied: `C & HasOrderBy`. */
export type Ordered<C> = C & HasOrderBy;

/** A collection whose rows also have the fields of `Added`, such as an included relation. */
export type Including<C extends HasRow, Added> = C & HasRow<CollectionRowOf<C> & Added>;

/** A query fragment: a function from one collection to another. `collection.with(fragment)` runs it. A fragment that only adds conditions is also called a scope. */
export type QueryFragment<In, Out> = (collection: In) => Out;

/** What a fragment made by `collection.fragment` accepts: a collection of the model, in the same namespace when the fragment's collection names one, narrowed to the same variant as that collection or to none, whose rows have every field of the model or of that variant. */
export type ModelFragmentReceiver<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
  VariantValue extends string | undefined = undefined,
> = HasRow<CollectionFieldsRow<TContract, ModelName, VariantValue, NsId>> &
  HasTypeState<
    [NsId] extends [never]
      ? { readonly variantValue: VariantValue }
      : { readonly variantValue: VariantValue; readonly nsId: NsId }
  > & { readonly modelName: ModelName };

/** The type state of a collection. */
export type CollectionTypeStateOf<C extends HasTypeState> = C[typeof TypeState];

/** The rows a collection produces, as one object type. Declarations print it by this name, so it never names `RowType`. */
export type CollectionRowOf<C extends HasRow> = C[typeof RowType] extends infer Row extends
  C[typeof RowType]
  ? { [K in keyof Row]: Row[K] }
  : never;
