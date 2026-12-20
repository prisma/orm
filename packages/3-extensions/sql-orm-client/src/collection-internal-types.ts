import type { Contract } from '@internal/contract/types';
import type { ExtractAggregateTypes, SqlStorage } from '@internal/sql-contract/types';
import type { Collection } from './collection';
import type { CollectionRowOf, HasRow, HasTypeState, RowType } from './collection-types';
import type {
  CheckedFilter,
  CollectionContext,
  CollectionTypeState,
  DefaultCollectionTypeState,
  DefaultModelRow,
  IncludeCombine,
  IncludeCombineBranch,
  IncludeRelationValue,
  IncludeScalar,
  ModelCallbackTools,
  RelationCardinality,
  ShorthandWhereFilter,
  VariantAwareModelAccessor,
  WhereCallbackResult,
} from './types';

export interface CollectionInit<TContract extends Contract<SqlStorage>> {
  readonly tableName?: string | undefined;
  readonly namespaceId: string;
  readonly state?: import('./types').CollectionState | undefined;
  readonly registry?: ReadonlyMap<string, CollectionConstructor<TContract>> | undefined;
  readonly includeRefinementMode?: boolean | undefined;
}

export type CollectionConstructor<TContract extends Contract<SqlStorage>> = new (
  ctx: CollectionContext<TContract>,
  modelName: string,
  options?: CollectionInit<TContract>,
) => Collection<TContract, string, unknown, CollectionTypeState>;

export type WithWhereState<State extends CollectionTypeState> = Omit<State, 'hasWhere'> & {
  readonly hasWhere: true;
};

export type WithVariantState<State extends CollectionTypeState, V extends string> = Omit<
  State,
  'variantValue'
> & {
  readonly variantValue: V;
};

export type IncludedRelationsForRow<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Row,
  NsId extends string = never,
> = Omit<Row, keyof DefaultModelRow<TContract, ModelName, NsId>>;

export type IncludeRefinementTerminals =
  | 'all'
  | 'first'
  | 'firstOrThrow'
  | 'aggregate'
  | 'groupBy'
  | 'create'
  | 'createAll'
  | 'createAndCount'
  | 'updateFirst'
  | 'updateAll'
  | 'updateAndCount'
  | 'deleteFirst'
  | 'deleteAll'
  | 'deleteAndCount'
  | 'upsert';

/**
 * The members a to-one refinement collection strips: the scalar reducers the
 * contract's emitted aggregate map declares, plus `combine`. Both reduce a
 * to-many relation; a to-one relation has nothing to reduce. A contract whose
 * map is unknown carries no typed reducers, so only `combine` is stripped —
 * subtracting the non-literal key set would strip the whole surface.
 */
export type IncludeRefinementScalarMethods<TContract extends Contract<SqlStorage>> =
  | (string extends keyof ExtractAggregateTypes<TContract> & string
      ? never
      : keyof ExtractAggregateTypes<TContract> & string)
  | 'combine';

export type IncludeRefinementCollection<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Row,
  State extends CollectionTypeState,
  IsToMany extends boolean,
> = Omit<
  Collection<TContract, ModelName, Row, State>,
  | IncludeRefinementTerminals
  | 'whereUnique'
  | 'everyRow'
  | (IsToMany extends true ? never : IncludeRefinementScalarMethods<TContract>)
>;

export type IsToManyRelation<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  RelName extends string,
  NsId extends string = never,
> = RelationCardinality<TContract, ModelName, RelName, NsId> extends '1:N' | 'N:M' ? true : false;

export type IncludeRefinementCollectionResult<RelatedName extends string> = HasRow &
  HasTypeState & { readonly modelName: RelatedName };

export type IncludeRefinementResult<RelatedName extends string, IsToMany extends boolean> =
  | IncludeRefinementCollectionResult<RelatedName>
  | (IsToMany extends true
      ? IncludeScalar<unknown> | IncludeCombine<Record<string, unknown>>
      : never);

export type StripRowType<T> = Omit<T, typeof RowType>;

export type IncludeRefinementValue<
  TContract extends Contract<SqlStorage>,
  ParentModelName extends string,
  RelName extends string,
  DefaultIncludedRow,
  RefinedResult,
  NsId extends string = never,
> =
  RefinedResult extends HasRow<infer V>
    ? // IncludeScalar / IncludeCombine carry a final value that must not be
      // cardinality-wrapped; Collection carries a raw row that still needs it.
      RefinedResult extends { readonly kind: 'includeScalar' | 'includeCombine' }
      ? V
      : RefinedIncludeRelationValue<
          TContract,
          ParentModelName,
          RelName,
          CollectionRowOf<HasRow<V>>,
          NsId
        >
    : IncludeRelationValue<TContract, ParentModelName, RelName, DefaultIncludedRow, NsId>;

/**
 * A refined to-one include is nullable whatever the relation's `nullable` flag
 * says: the refinement's filter can exclude the related row.
 */
type RefinedIncludeRelationValue<
  TContract extends Contract<SqlStorage>,
  ParentModelName extends string,
  RelName extends string,
  IncludedRow,
  NsId extends string = never,
> =
  RelationCardinality<TContract, ParentModelName, RelName, NsId> extends '1:1' | 'N:1'
    ? IncludedRow | null
    : IncludedRow[];

export type WhereInput<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
  ModelName extends string,
  VariantValue extends string | undefined = undefined,
> =
  | ((
      model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
      tools: ModelCallbackTools<TContract, ModelName, NsId>,
    ) => WhereCallbackResult<TContract>)
  | ShorthandWhereFilter<TContract, NsId, ModelName>;

/** The callback form of the filter of `first` and `firstOrThrow`. */
export type FirstCallback<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
  ModelName extends string,
  VariantValue extends string | undefined,
> = (
  model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
  tools: ModelCallbackTools<TContract, ModelName, NsId>,
) => WhereCallbackResult<TContract>;

/** The object form of the filter of `first` and `firstOrThrow`, checked for `undefined`. */
export type CheckedWhereObject<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
  ModelName extends string,
  Given,
> = CheckedFilter<Given, ShorthandWhereFilter<TContract, NsId, ModelName>, 'first'>;

export interface IncludeRefinementEvaluation {
  readonly nestedState: import('./types').CollectionState;
  readonly scalarSelector: IncludeScalar<unknown> | undefined;
  readonly combineBranches: Readonly<Record<string, IncludeCombineBranch>> | undefined;
}

export type IncludeRefinementHandler<
  TContract extends Contract<SqlStorage>,
  RelatedName extends string,
  IsToMany extends boolean,
> = (
  collection: IncludeRefinementCollection<
    TContract,
    RelatedName,
    DefaultModelRow<TContract, RelatedName>,
    DefaultCollectionTypeState,
    IsToMany
  >,
) => IncludeRefinementResult<RelatedName, IsToMany>;
