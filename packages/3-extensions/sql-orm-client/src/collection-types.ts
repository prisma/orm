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

/** The fact that the chain has said which rows a write covers, with a filter or with `everyRow()`: the type-state flag `hasWhere` is `true`. Write `Filtered<C>` for such a collection; error messages print `HasWhere`. */
export interface HasWhere extends HasTypeState<{ readonly hasWhere: true }> {
  readonly [FilterApplied]?: true;
}

/** What `everyRow` needs: a collection that is not known to be filtered. */
export interface HasNoFilter extends HasTypeState<{ readonly hasWhere: boolean }> {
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

/**
 * A query fragment that may leave the collection unchanged, such as `(posts) => title && posts.where({ title })`.
 *
 * `false` is refused next to `undefined` or `null`. A value typed `boolean | undefined` gives both, and there `flag && posts.where({ flag })` would drop the filter for `false`.
 */
export type OptionalFragment<In, Out> =
  | FragmentReturning<In, Out | false | ''>
  | FragmentReturning<In, Out | undefined | null | ''>;

declare const onlyAny: unique symbol;
declare const triedLast: unique symbol;

/** A type that only `any` can be given to. `with` uses it to give the receiver's type to a function that returns `any`. */
export interface OnlyAny {
  readonly [onlyAny]: never;
}

/** A function from `In` to `Out`, as an overload of `with` takes it. TypeScript compares arguments with every overload strictly before it accepts `any` for another type, and the optional property no function has fails that first comparison, so a function that returns `any` reaches the overload for `OnlyAny`. */
export type FragmentReturning<In, Out> = ((collection: In) => Out) & {
  readonly [triedLast]?: never;
};

/** What the compiler prints when the function given to `with` may return `false`, `0` or nothing where a filter would be lost. */
export type SkipHint =
  'return the collection; for a number or an optional boolean, write value !== undefined && …, or value === true && …';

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
