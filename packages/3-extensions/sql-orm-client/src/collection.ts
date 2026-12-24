import type { Contract } from '@internal/contract/types';
import type {
  AnnotationValue,
  MetaBuilder,
  OperationKind,
} from '@internal/framework-components/runtime';
import { AsyncIterableResult, createMetaBuilder } from '@internal/framework-components/runtime';
import type { HasCapabilities } from '@internal/sql-contract/capability-providers';
import type { ExtractCodecTypes, SqlStorage } from '@internal/sql-contract/types';
import { objectMemberNames } from '@internal/sql-operations/family-wiring';
import {
  LockingClause,
  type LockOptionCapabilities,
  type LockStrength,
  type LockStrengthCapabilities,
  type LockWaitOptions,
  lockOptionCapabilities,
  lockStrengthCapabilities,
  type OrderByItem,
  type WhereArg,
} from '@internal/sql-relational-core/ast';
import type { CollectionMethodReceiver } from '@internal/sql-relational-core/collection-methods';
import { type TraitExpression, toExpr } from '@internal/sql-relational-core/expression';
import {
  type LockWaitRequest,
  lockIncompatible,
  lockWaitPolicyOf,
} from '@internal/sql-relational-core/family-wiring';
import type { Preparable } from '@internal/sql-relational-core/plan';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { SimplifyDeep } from '@internal/utils/simplify-deep';
import { createAggregateBuilder, isAggregateSelector } from './aggregate-builder';
import { resolveAggregate } from './aggregate-codecs';
import { emptyAggregateResult } from './aggregate-empty-result';
import { aggregateOperationNames } from './aggregate-operations';
import {
  callerColumn,
  mapCursorValuesToColumns,
  mapFieldsToColumnRefs,
  mapSelectedFieldsToColumns,
} from './collection-column-mapping';
import {
  addressedModel,
  addressedName,
  assertDistinctOnCapability,
  assertLockCapability,
  hasCompleteUniqueKey,
  isToOneCardinality,
  type ResolvedRelation,
  resolveIncludeRelation,
  resolveModelTableName,
  resolvePolymorphismInfo,
  resolveUpsertConflictColumns,
} from './collection-contract';
import {
  consumeFirstRow,
  describeCollectionFirst,
  describeCollectionFirstOrThrow,
  describeCollectionRows,
  runQuery,
} from './collection-dispatch';
import type {
  CollectionConstructor,
  CollectionInit,
  IncludedRelationsForRow,
  IncludeRefinementCollection,
  IncludeRefinementCollectionResult,
  IncludeRefinementResult,
  IncludeRefinementValue,
  IsToManyRelation,
  RelatedTypeState,
  WhereInput,
  WithVariantState,
} from './collection-internal-types';
import {
  type CollectionMethodTable,
  type ContributedCollectionMethods,
  collectionMethodTable,
  createCollectionMethods,
} from './collection-methods';
import { assertModelFieldNames } from './collection-runtime';
import {
  type CollectionTables,
  createCollectionTables,
  createIncludeTables,
  includeAlias,
  storageOfColumn,
  tableAliases,
  withScopeCopy,
} from './collection-tables';
import type {
  CallWhereFirstOrPassAllToWhereForEveryRow,
  CollectionRowOf,
  CollectionTypeStateOf,
  Filtered,
  HasNoUniqueFilter,
  HasNoVariant,
  HasOrderBy,
  HasRow,
  HasTypeState,
  HasUniqueFilter,
  HasWhere,
  Including,
  ModelFragmentReceiver,
  ModelNotReadFromAView,
  Ordered,
  QueryFragment,
  RowType,
  SourceKind,
  TypeState,
  UniquelyFiltered,
  WithoutUniqueFilter,
} from './collection-types';
import { isAll, shorthandToWhereExpr, whereArgOf } from './filters';
import {
  assertFragmentBody,
  assertModelFragmentReceiver,
  assertModelFragmentSource,
  type FragmentFacts,
  type FragmentFactsType,
  type WithFacts,
} from './fragments';
import { GroupedCollection } from './grouped-collection';
import {
  createIncludeCombine,
  createIncludeScalar,
  isCollectionStateCarrier,
  isIncludeCombine,
  isIncludeScalar,
} from './include-descriptors';
import { assertPreparableIncludes } from './include-strategy';
import { assertLockCompatible } from './lock-guards';
import { createModelAccessor, createModelCallbackTools } from './model-accessor';
import { assertCursorCompatibleOrder, assertDistinctOnCompatibleOrder } from './order-by-guards';
import {
  asPreparedOrmCall,
  type CallHashInput,
  modelHashInput,
  type OrmCall,
  ormResults,
  planHashInput,
  preparedRowsCall,
  preparedValueCall,
  runOrmCall,
  streamOrmCall,
} from './orm-call';
import { ormError } from './orm-errors';
import type { PreparedCollection } from './prepared-collection';
import { compileAggregate, type InsertConflictSkip } from './query-plan';
import { parseMutationInput } from './relation-mutations';
import type { RelationCollection } from './relation-mutator';
import {
  createAllGraph,
  createGraph,
  createVariantGraph,
  deleteAllGraph,
  deleteFirstGraph,
  updateAllGraph,
  updateFirstGraph,
  upsertGraph,
} from './statement-graph/collection-graphs';
import { resolveConflict, variantInOwnTableOf } from './statement-graph/conflict-keys';
import { Graph } from './statement-graph/graph';
import { describeCollectionRead } from './statement-graph/read-graph';
import { executeGraph, queryGraph } from './statement-graph/run-graph';
import { ownTableVariantOf, updatesNothing, updateValuesOf } from './statement-graph/storage-rows';
import {
  type AggregateBuilder,
  type AggregateIncludeReducers,
  type AggregateResult,
  type AggregateSpec,
  type CallContext,
  type CheckedFilter,
  type CollectionContext,
  type CollectionFieldsRow,
  type CollectionQueryable,
  type CollectionState,
  type CollectionTarget,
  type CollectionTargetRow,
  type CollectionTypeState,
  type CursorValues,
  type DefaultCollectionTypeState,
  type DiscriminatorValues,
  type ExactKeys,
  emptyGroupPagingState,
  emptyState,
  type IncludeCombine,
  type IncludeCombineBranch,
  type IncludeExpr,
  type IncludeRelationOwner,
  type IncludeRelationOwnerNamespace,
  type IncludeRelationValue,
  type IncludeScalar,
  type InferRootRow,
  type ModelCallbackTools,
  type MutationCreateInput,
  type MutationUpdateInput,
  type RelationTarget,
  type ResolvedCreateInput,
  type ResolvedCreateInputWithRelations,
  type ResolvedScalarCreateInput,
  type ScalarUpdateInput,
  type ScalarUpdateValues,
  type ShorthandWhereFilter,
  type SourceKindOf,
  type UniqueConstraintCriterion,
  type UniqueKeyFieldList,
  type VariantAwareIncludeRelationNames,
  type VariantAwareModelAccessor,
  type VariantModelRow,
  type VariantRowOf,
  type WhereCallbackResult,
  type WithNsId,
} from './types';
import {
  assertFilter,
  assertReturnedCondition,
  type CallPlace,
  describeGiven,
  isNestedWrite,
} from './undefined-values';
import { narrowedToVariant } from './variant-condition';
import { isWhereDirectInput, normalizeWhereArg, type WhereDirectInput } from './where-interop';
import {
  assertBulkWriteIgnoresNothing,
  assertCreateIgnoresNothing,
  assertCreatesThroughVariant,
  assertModelIsWritten,
  assertRelationUpdateIgnoresNothing,
  assertWriteHasCondition,
  type CreateMethod,
} from './write-guards';

type Annotations = ReadonlyMap<string, AnnotationValue<unknown, OperationKind>>;

type OrderBySelector<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantName extends string | undefined,
  NsId extends string,
> = (
  model: VariantAwareModelAccessor<TContract, ModelName, VariantName, NsId>,
  tools: ModelCallbackTools<TContract, ModelName, NsId, VariantName>,
) => OrderByItem;

type LockMethodArgs<Capabilities, Strength extends LockStrength> =
  HasCapabilities<
    Capabilities,
    LockStrengthCapabilities[Strength] | LockOptionCapabilities['of']
  > extends true
    ? [options?: LockWaitOptions<Capabilities>]
    : never;

type FirstArguments = [filter?: unknown, configure?: (meta: MetaBuilder<'read'>) => void];

type WriteConfigure = (meta: MetaBuilder<'write'>) => void;

type CollectionFieldName<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  State extends CollectionTypeState,
> = keyof CollectionFieldsRow<TContract, ModelName, State['variantValue'], State['nsId']> & string;

type UpdateCallback<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  VariantValue extends string | undefined,
  NsId extends string,
> = (
  model: VariantAwareModelAccessor<TContract, ModelName, VariantValue, NsId>,
  tools: ModelCallbackTools<TContract, ModelName, NsId, VariantValue>,
) => Readonly<Record<string, unknown>>;

/**
 * Ask the database to skip rows that collide with a unique constraint
 * instead of failing the whole statement.
 *
 * `conflictOn` names the fields of the unique key or primary key to
 * watch, in any order; omit it to skip on any unique constraint of the table. Requires the
 * contract capability `db.insertOnConflictSkip`, and also
 * `db.insertOnConflictTarget` when `conflictOn` is given or
 * `db.insertOnConflictWithoutTarget` when it is omitted.
 */
export interface CreateConflictOptions<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string = never,
> {
  readonly onConflict: 'skip';
  readonly conflictOn?: UniqueKeyFieldList<TContract, ModelName, NsId>;
}

/** The collection `first` or `firstOrThrow` is running `where` on, while it runs: `where` may be overridden by a custom collection class and given another filter object, so its errors name the call that was made. */
const oneRowCalls = new WeakMap<object, 'first' | 'firstOrThrow'>();

function splitCreateArguments<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
>(
  optionsOrConfigure:
    | CreateConflictOptions<TContract, ModelName, NsId>
    | WriteConfigure
    | undefined,
  configure: WriteConfigure | undefined,
): {
  options: CreateConflictOptions<TContract, ModelName, NsId> | undefined;
  configureCallback: WriteConfigure | undefined;
} {
  if (typeof optionsOrConfigure === 'function') {
    return { options: undefined, configureCallback: optionsOrConfigure };
  }
  return { options: optionsOrConfigure, configureCallback: configure };
}

/** What `fragment` reads from the collection it is called on: its contract, its model and its query state. */
interface FragmentSource {
  readonly modelName: string;
  readonly namespaceId: string;
  readonly state: CollectionState;
  readonly ctx: { readonly context: { readonly contract: Contract<SqlStorage> } };
}

type ContractOf<C extends FragmentSource> = C['ctx']['context']['contract'];

type ModelNameOf<C extends FragmentSource> = C['modelName'];

/** The compile error `fragment` gives on a collection whose type records a filter, an order or an include. */
interface FragmentNeedsRootCollection {
  readonly fragmentNeedsRootCollection: 'the fragment is built from the model alone, so call fragment on the root collection of the model';
}

type HasRowBeyondModel<
  Self extends FragmentSource,
  NsId extends string,
  VariantValue extends string | undefined,
> = Self extends HasRow
  ? [
      Exclude<
        keyof CollectionRowOf<Self>,
        keyof CollectionFieldsRow<ContractOf<Self>, ModelNameOf<Self>, VariantValue, NsId>
      >,
    ] extends [never]
    ? false
    : true
  : false;

type RootCollectionOnly<
  Self extends FragmentSource,
  NsId extends string,
  VariantValue extends string | undefined,
> = Self extends HasWhere | HasOrderBy
  ? FragmentNeedsRootCollection
  : HasRowBeyondModel<Self, NsId, VariantValue> extends true
    ? FragmentNeedsRootCollection
    : unknown;

type RootState<NsId extends string> = [NsId] extends [never]
  ? DefaultCollectionTypeState
  : WithNsId<DefaultCollectionTypeState, NsId>;

type ModelFragmentBody<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  NsId extends string,
  VariantValue extends string | undefined,
> = [VariantValue] extends [string]
  ? Collection<
      TContract,
      ModelName,
      VariantModelRow<TContract, ModelName, VariantValue, NsId>,
      WithVariantState<RootState<NsId>, VariantValue>
    >
  : [NsId] extends [never]
    ? Collection<TContract, ModelName>
    : Collection<TContract, ModelName, InferRootRow<TContract, ModelName, NsId>, RootState<NsId>>;

export class CollectionBase<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Row = SimplifyDeep<InferRootRow<TContract, ModelName>>,
  State extends CollectionTypeState = DefaultCollectionTypeState,
> implements HasRow<Row>, HasTypeState<State>
{
  declare readonly [TypeState]: State;
  declare readonly [RowType]: Row;
  declare readonly [SourceKind]?: SourceKindOf<TContract, ModelName, State['nsId']>;
  declare readonly _row?: CollectionRowOf<this>;
  /** @internal */
  readonly ctx: CollectionContext<TContract>;
  /** @internal */
  private readonly contract: TContract;
  /** @internal */
  readonly modelName: ModelName;
  /** @internal */
  readonly tableName: string;
  /** @internal */
  readonly namespaceId: State['nsId'];
  /** @internal */
  readonly state: CollectionState;
  /** @internal */
  readonly registry: ReadonlyMap<string, CollectionConstructor<TContract>>;
  /** @internal */
  readonly includeRefinementMode: boolean;
  #using: ReturnType<typeof createCollectionMethods> | undefined;

  constructor(
    ctx: CollectionContext<TContract>,
    modelName: ModelName,
    options: CollectionInit<TContract>,
  ) {
    this.ctx = ctx;
    this.contract = ctx.context.contract;
    this.modelName = modelName;
    this.namespaceId = options.namespaceId;
    this.tableName =
      options.tableName ?? resolveModelTableName(this.contract, options.namespaceId, modelName);
    this.state =
      options.state ??
      emptyState(
        createCollectionTables(this.contract, options.namespaceId, modelName, this.tableName),
      );
    this.registry = options.registry ?? new Map<string, CollectionConstructor<TContract>>();
    this.includeRefinementMode = options.includeRefinementMode ?? false;
    this.#installAggregateReducers();
  }

  /**
   * Install one include-scalar reducer per operation the composed registry contributes — the runtime mirror of the contract's emitted aggregate map, which types the reducers as {@link AggregateIncludeReducers} on the public {@link Collection} surface. The reducers live on the instance because their names are the registry's, not the class declaration's.
   *
   * A name in {@link reservedCollectionMemberNames} gets no reducer; ORM composition refuses it with `ORM.AGGREGATE_OPERATION_RESERVED`. So does a name in {@link objectMemberNames}, which ORM composition refuses too. A member a custom collection class declares, at any depth, keeps its name, and the operation gets no reducer there. A method of this class that is not reserved, which a later 8.x release may add, is shadowed by the reducer, so an extension that already used the name keeps working; such a member must be a method, because an instance field is already the instance's own property here and keeps its name.
   */
  #installAggregateReducers(): void {
    for (const operation of aggregateOperationNames(this.ctx.context.aggregateDescriptors)) {
      if (
        reservedCollectionMemberNames.has(operation) ||
        objectMemberNames.has(operation) ||
        Object.hasOwn(this, operation) ||
        this.#declaredByCustomClass(operation)
      ) {
        continue;
      }
      Object.defineProperty(this, operation, {
        value: (field?: string) => this.#includeScalarReducer(operation, field),
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
  }

  #declaredByCustomClass(name: string): boolean {
    for (
      let prototype: unknown = Object.getPrototypeOf(this);
      typeof prototype === 'object' && prototype !== null && prototype !== CollectionBase.prototype;
      prototype = Object.getPrototypeOf(prototype)
    ) {
      if (Object.hasOwn(prototype, name)) return true;
    }
    return false;
  }

  /**
   * Scalar reducer — reduces a to-many relation to the operation's value over
   * the related rows. Use inside an `include(...)` refinement callback as
   * `include(..., (rel) => rel.count())`; throws if called elsewhere. The
   * parent row's relation field becomes that value instead of an array. A
   * call without a field aggregates over rows; a call with one aggregates the
   * field's storage column.
   */
  #includeScalarReducer(operation: string, field: string | undefined): IncludeScalar<unknown> {
    this.#assertIncludeRefinementMode(`${operation}()`);
    if (field === undefined) {
      return createIncludeScalar(operation, this.state);
    }
    const { tables, variantValue } = this.state;
    const { table, column } = callerColumn(
      this.contract,
      this.namespaceId,
      this.modelName,
      tables,
      variantValue,
      field,
    );
    return createIncludeScalar(operation, this.state, table.column(column));
  }

  /**
   * Narrow the collection with a `WHERE` predicate. Returns a new
   * collection — chain further builders or run a terminal on it.
   *
   * Accepts a callback receiving a typed model accessor, a raw
   * `WhereArg` expression, or a shorthand field/value object. Multiple
   * calls are AND-combined.
   *
   * ```typescript
   * // Callback form with column-level operators:
   * const matches = await db.orm.User.where((u) => u.email.eq('alice@example.com')).all();
   *
   * // Shorthand object form:
   * const user = await db.orm.User.where({ id: 1, active: true }).first();
   *
   * // Chained AND — still a builder, run a terminal to execute:
   * const adults = await db.orm.User.where({ active: true }).where((u) => u.age.gt(18)).all();
   * ```
   */
  where<Self>(
    this: Self,
    fn: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
  ): Filtered<Self>;
  where<Self>(this: Self, input: WhereDirectInput): Filtered<Self>;
  where<Self, Given extends object>(
    this: Self,
    filters: CheckedFilter<Given, ShorthandWhereFilter<TContract, State['nsId'], ModelName>>,
  ): Filtered<Self>;
  where<Self, Given extends object>(
    this: Self,
    filters: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>
    >,
  ): Filtered<Self>;
  where<Given>(
    filters: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more rows; to match rows that have no value, pass null',
      'the filter may be undefined; if it is required, check it before the query; if it is optional, use with(), which then matches more rows',
      (
        model: VariantAwareModelAccessor<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
        tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
      ) =>
        | WhereCallbackResult<TContract>
        | 'the function must return a condition; if the filter is optional, move the test into with()'
    >,
  ): Filtered<this>;
  where(filter: unknown): Filtered<this> {
    return this.#filteredBy(filter, oneRowCalls.get(this) ?? 'where');
  }

  #filteredBy(filter: unknown, method: 'where' | 'first' | 'firstOrThrow'): Filtered<this> {
    const input = blindCast<
      | WhereDirectInput
      | ((
          model: VariantAwareModelAccessor<
            TContract,
            ModelName,
            State['variantValue'],
            State['nsId']
          >,
          tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
        ) => WhereCallbackResult<TContract>)
      | ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'the overloads take these forms, and shorthandToWhereExpr refuses anything else'
    >(filter);
    const tables = withScopeCopy(this.state.tables);
    const whereArg =
      typeof input === 'function'
        ? this.#conditionOf(input, tables, method)
        : isWhereDirectInput(input)
          ? input
          : shorthandToWhereExpr(
              this.ctx.context,
              this.namespaceId,
              this.modelName,
              input,
              tables,
              method,
              this.state.variantValue,
            );
    if (isAll(whereArg)) {
      return this.#cloneSelf<HasWhere>({ whereAll: true, whereCalled: true });
    }
    const condition = normalizeWhereArg(whereArg, {
      contract: this.contract,
      tables: tableAliases(tables),
    });

    if (!condition) {
      return this.#cloneSelf<HasWhere>({ whereCalled: true });
    }

    return this.#cloneSelf<HasWhere>({
      tables,
      filters: [...this.state.filters, condition],
      whereCalled: true,
    });
  }

  #conditionOf(
    filter: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
    tables: CollectionTables,
    method: 'where' | 'first' | 'firstOrThrow',
  ): WhereArg {
    const place = {
      method,
      oneRow: method === 'where' ? undefined : method,
      nestedWrite: isNestedWrite(this),
    };
    const condition = filter(
      createModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>(
        this.ctx.context,
        this.namespaceId,
        this.modelName,
        tables,
        this.state.variantValue,
        place,
      ),
      this.#callbackTools(tables, place),
    );
    assertReturnedCondition(condition, { ...place, model: this.#addressedModelName() });
    return whereArgOf(condition);
  }

  /**
   * The collection methods packages contribute for this model. Each contribution reads the model and names its methods. Each method returns this collection with the method's filter and order added.
   */
  get using(): ContributedCollectionMethods<
    TContract,
    ModelName,
    State['nsId'],
    this,
    CollectionMethodTable<TContract, ModelName, State['nsId'], State['variantValue']>
  > {
    this.#using ??= createCollectionMethods(
      blindCast<CollectionMethodReceiver, 'a collection has where and orderBy'>(this),
      collectionMethodTable(
        this.ctx.context,
        this.namespaceId,
        this.modelName,
        this.state.variantValue,
      ),
      this.#addressedModelName(),
    );
    return blindCast<
      ContributedCollectionMethods<
        TContract,
        ModelName,
        State['nsId'],
        this,
        CollectionMethodTable<TContract, ModelName, State['nsId'], State['variantValue']>
      >,
      'the run time offers the methods each contribution gives this model, as the type does for the registry'
    >(this.#using);
  }

  whereUnique<Self>(
    this: Self,
    criterion: UniqueConstraintCriterion<
      TContract,
      ModelName,
      State['nsId'],
      State['variantValue']
    >,
  ): UniquelyFiltered<Self>;
  whereUnique(
    criterion: UniqueConstraintCriterion<
      TContract,
      ModelName,
      State['nsId'],
      State['variantValue']
    >,
  ): UniquelyFiltered<this> {
    if (this.includeRefinementMode) {
      throw ormError(
        'ORM.INCLUDE_INVALID',
        'whereUnique() is not available inside include() refinement callbacks',
        { meta: { action: 'whereUnique()' } },
      );
    }
    if (
      !hasCompleteUniqueKey(
        this.contract,
        this.namespaceId,
        this.modelName,
        this.state.variantValue,
        criterion,
      )
    ) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `whereUnique() for model "${this.#addressedModelName()}" needs a value for every field of the primary key or of one unique constraint`,
        {
          meta: { method: 'whereUnique', argument: 'criterion', model: this.#addressedModelName() },
        },
      );
    }
    const tables = withScopeCopy(this.state.tables);
    const filter = normalizeWhereArg(
      shorthandToWhereExpr(
        this.ctx.context,
        this.namespaceId,
        this.modelName,
        blindCast<
          ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
          'a unique criterion gives values to fields of the model and the variant'
        >(criterion),
        tables,
        'whereUnique',
        this.state.variantValue,
      ),
      { contract: this.contract, tables: tableAliases(tables) },
    );

    return this.#cloneSelf<HasWhere & HasUniqueFilter>(
      filter
        ? { tables, filters: [...this.state.filters, filter], whereCalled: true }
        : { whereCalled: true },
    );
  }

  #callbackTools(
    tables: CollectionTables,
    place?: CallPlace,
  ): ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']> {
    return createModelCallbackTools(
      this.ctx.context,
      this.namespaceId,
      this.modelName,
      tables,
      this.state.variantValue,
      place,
    );
  }

  /**
   * Call `fn`, a query fragment, with this collection and return its result. When `fn` returns `undefined`, `null`, `false` or `''`, as `(posts) => title && posts.where({ title })` does without a title, the result is this collection, unchanged. `fn` may be a scope, which only imposes conditions and declares the fields it needs, or a fragment for what `where` cannot express, such as a shared `select` and `include`, an order or a limit. A condition on one row that needs no declared fields is `where(rowFragment)`. For a fragment made by the client's `fragment` method, the result is this collection's own type plus the filter and order the fragment's body established.
   */
  with<Self, Facts extends FragmentFacts>(
    this: Self,
    fragment: ((collection: NoInfer<Self>) => unknown) & { readonly [FragmentFactsType]: Facts },
  ): WithFacts<Self, Facts>;
  with<Self>(this: Self, fn: (collection: Self) => { readonly any: never }): Self;
  with<Self, Out extends object>(
    this: Self,
    fn: ((collection: Self) => Out) & { readonly 'not a function'?: never },
  ): Out;
  with<Self>(
    this: Self,
    fn:
      | (((collection: Self) => NoInfer<Self> | false | '') & { readonly 'not a function'?: never })
      | (((collection: Self) => NoInfer<Self> | undefined | null | '') & {
          readonly 'not a function'?: never;
        }),
  ): Self;
  with<Self, Out extends object>(
    this: Self,
    fn: ((collection: Self) => Out | false | '') & { readonly 'not a function'?: never },
  ): Self | Out;
  with<Self, Out extends object>(
    this: Self,
    fn: ((
      collection: Self,
    ) =>
      | Out
      | undefined
      | null
      | ''
      | 'return the collection; for a number or an optional boolean, write value !== undefined && …, or value === true && …') & {
      readonly 'not a function'?: never;
    },
  ): Self | Out;
  with(fn: (collection: unknown) => unknown): unknown {
    const result = fn(this);
    if (result === undefined || result === null || result === false || result === '') {
      return this;
    }
    if (typeof result !== 'object' && typeof result !== 'function') {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `Cannot apply with to ${this.#addressedModelName()}: its function returned ${describeGiven(result)}`,
        {
          why:
            typeof result === 'number' || typeof result === 'bigint'
              ? 'with leaves the collection unchanged for undefined, null, false and an empty string only. A number that is 0 would drop a filter that was meant.'
              : 'with leaves the collection unchanged for undefined, null, false and an empty string only. Any other value that is not a collection is a mistake in the function.',
          fix: 'Return the collection, or the result of a call that reads or writes. For a filter on a number, write .with((q) => value !== undefined && q.where({ field: value })).',
          meta: {
            method: 'with',
            model: this.#addressedModelName(),
            problem: 'with-result-invalid',
          },
        },
      );
    }
    return result;
  }

  /**
   * Define a query fragment for this collection's model, such as a shared `select` and `include`. The body is typed once, against the model's plain collection, or after `variant()` the variant's. The fragment can be applied to any collection of the same model and variant that `select` has not narrowed.
   *
   * The fragment is built from the model alone, so call `fragment` on the model's root collection, or on `variant()` of it. On a collection with other chained calls it throws `ORM.ARGUMENT_INVALID`. The type check is partial: it refuses a collection whose type records a filter, an order or an include, and a collection typed by a type parameter, such as `this` in a class method; it does not see `limit`, `offset`, `select`, `cursor`, `distinct` or a lock, a union with a root collection, or a value typed as the plain collection.
   *
   * ```ts
   * const summary = db.Post.fragment((posts) => posts.select('id', 'title').include('user'));
   * db.User.include('posts', (posts) => posts.with(summary));
   * ```
   */
  fragment<
    Self extends FragmentSource,
    NsId extends string,
    Result,
    VariantValue extends string | undefined = undefined,
  >(
    this: Self &
      HasTypeState<{ readonly nsId: NsId; readonly variantValue: VariantValue }> &
      RootCollectionOnly<Self, NsId, VariantValue>,
    body: (
      collection: ModelFragmentBody<ContractOf<Self>, ModelNameOf<Self>, NsId, VariantValue>,
    ) => Result,
  ): QueryFragment<
    ModelFragmentReceiver<ContractOf<Self>, ModelNameOf<Self>, NsId, VariantValue>,
    Result
  > {
    assertFragmentBody(body);
    assertModelFragmentSource(this);
    const source = {
      modelName: this.modelName,
      namespaceId: this.namespaceId,
      variantValue: this.state.variantValue,
    };
    return (collection) => {
      assertModelFragmentReceiver(source, collection);
      return body(
        blindCast<
          ModelFragmentBody<ContractOf<Self>, ModelNameOf<Self>, NsId, VariantValue>,
          'a collection of this model and variant that select has not narrowed has the methods of the plain collection of that variant'
        >(collection),
      );
    };
  }

  /**
   * Narrow a polymorphic model to the variant declared with the given
   * discriminator value. The returned collection has the variant's row
   * shape and a discriminator filter is automatically applied. Call
   * `.variant(...)` once, on the base collection: a collection that
   * already has a variant selected refuses it. To select a different
   * variant, start again from the base collection.
   *
   * ```typescript
   * // Read only admin users (STI):
   * const admins = await db.orm.User.variant('admin').all();
   *
   * // Iterate the rows:
   * for await (const admin of db.orm.User.variant('admin').all()) {
   *   console.log(admin.role);
   * }
   *
   * // Insert under a variant — discriminator is injected automatically:
   * await db.orm.User.variant('admin').create({ name: 'Ada', role: 'super' });
   * ```
   */
  variant<
    V extends DiscriminatorValues<TContract, ModelName, S['nsId']>,
    S extends CollectionTypeState = State,
    R = Row,
  >(
    this: HasTypeState<S> & HasRow<R> & HasNoVariant,
    value: V,
  ): Collection<
    TContract,
    ModelName,
    VariantRowOf<TContract, ModelName, V, S['nsId'], R>,
    WithVariantState<S, V>
  >;
  variant<V extends DiscriminatorValues<TContract, ModelName, State['nsId']>>(
    this: HasNoVariant,
    value: V,
  ): Collection<
    TContract,
    ModelName,
    VariantModelRow<TContract, ModelName, V, State['nsId']>,
    WithVariantState<State, V>
  >;
  variant<V extends DiscriminatorValues<TContract, ModelName, State['nsId']>>(
    value: V,
  ): Collection<
    TContract,
    ModelName,
    VariantModelRow<TContract, ModelName, V, State['nsId']>,
    WithVariantState<State, V>
  > {
    const polyInfo = resolvePolymorphismInfo(this.contract, this.namespaceId, this.modelName);
    const selectedVariantValue = this.state.variantValue;

    if (selectedVariantValue !== undefined) {
      const variantName = this.#addressedModelName();
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `variant("${value}") cannot be called on a collection of "${variantName}", which is already narrowed to the variant "${selectedVariantValue}" of model "${this.modelName}"; use it as it is, or call variant() on "${this.modelName}"`,
        {
          meta: {
            method: 'variant',
            model: variantName,
            variant: selectedVariantValue,
            variantModel: variantName,
            selectedValue: selectedVariantValue,
            reason: 'variant-already-selected',
          },
        },
      );
    }

    const variantInfo = polyInfo?.variants.get(value);

    if (!polyInfo || !variantInfo) {
      const declaredValues = [...(polyInfo?.variants.keys() ?? [])];
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        declaredValues.length === 0
          ? `variant("${value}") cannot narrow model "${this.modelName}": it declares no discriminator values`
          : `variant("${value}") cannot narrow model "${this.modelName}": the declared discriminator values are ${declaredValues.map((declared) => `"${declared}"`).join(', ')}`,
        {
          meta: {
            method: 'variant',
            argument: 'value',
            model: this.modelName,
            value,
            declaredValues,
          },
        },
      );
    }

    return this.#cloneWithRow<
      VariantModelRow<TContract, ModelName, V, State['nsId']>,
      WithVariantState<State, V>
    >(
      narrowedToVariant(
        this.contract,
        this.namespaceId,
        this.modelName,
        this.state,
        variantInfo.value,
      ),
    );
  }

  /**
   * Eagerly load a related model. The relation appears on every
   * returned row under its declared name; to-one relations are mapped
   * to a single object (or `null`), to-many relations to an array.
   *
   * An optional refinement callback receives a child collection that
   * can be further constrained, projected, ordered, paginated, or
   * reduced to scalars via `count()`/`sum()`/etc. or to multiple
   * sub-aggregates via `combine()`.
   *
   * ```typescript
   * // Simple include — every user comes back with its posts array:
   * const users = await db.orm.User.include('posts').all();
   *
   * // Refine the related collection:
   * const withRecent = await db.orm.User.include('posts', (posts) =>
   *   posts.where({ published: true }).orderBy((p) => p.createdAt.desc()).limit(5),
   * ).all();
   *
   * // Reduce a to-many relation to a scalar value:
   * const withCounts = await db.orm.User.include('posts', (posts) => posts.count()).all();
   *
   * // Multiple sub-views via combine():
   * const overview = await db.orm.User.include('posts', (posts) =>
   *   posts.combine({ recent: posts.limit(3), total: posts.count() }),
   * ).all();
   * ```
   */
  include<
    RelName extends VariantAwareIncludeRelationNames<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >,
    RelationOwner extends string = IncludeRelationOwner<
      TContract,
      ModelName,
      State['variantValue'],
      RelName,
      State['nsId']
    > &
      string,
    OwnerNs extends string = IncludeRelationOwnerNamespace<
      TContract,
      ModelName,
      State['variantValue'],
      RelName,
      State['nsId']
    >,
    Target extends CollectionTarget = RelationTarget<TContract, RelationOwner, RelName, OwnerNs>,
    Self extends HasRow = never,
  >(
    this: Self,
    relationName: RelName,
  ): Including<
    Self,
    {
      [K in RelName]: IncludeRelationValue<
        TContract,
        RelationOwner,
        K,
        SimplifyDeep<
          CollectionTargetRow<
            TContract,
            Target['model'],
            Target['namespace'],
            Target['variantValue']
          >
        >,
        OwnerNs
      >;
    }
  >;
  include<
    RelName extends VariantAwareIncludeRelationNames<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >,
    RelationOwner extends string = IncludeRelationOwner<
      TContract,
      ModelName,
      State['variantValue'],
      RelName,
      State['nsId']
    > &
      string,
    OwnerNs extends string = IncludeRelationOwnerNamespace<
      TContract,
      ModelName,
      State['variantValue'],
      RelName,
      State['nsId']
    >,
    Target extends CollectionTarget = RelationTarget<TContract, RelationOwner, RelName, OwnerNs>,
    RelatedRow = SimplifyDeep<
      CollectionTargetRow<TContract, Target['model'], Target['namespace'], Target['variantValue']>
    >,
    IsToMany extends boolean = IsToManyRelation<TContract, RelationOwner, RelName, OwnerNs>,
    RefinedResult extends IncludeRefinementResult<
      Target['model'],
      IsToMany
    > = IncludeRefinementCollectionResult<Target['model']> & HasRow<RelatedRow>,
    Self extends HasRow = never,
  >(
    this: Self,
    relationName: RelName,
    refineFn: (
      collection: NoInfer<
        IncludeRefinementCollection<
          TContract,
          Target['model'],
          RelatedRow,
          RelatedTypeState<Target['variantValue']>,
          IsToMany
        >
      >,
    ) => RefinedResult,
  ): Including<
    Self,
    {
      [K in RelName]: IncludeRefinementValue<
        TContract,
        RelationOwner,
        K,
        RelatedRow,
        RefinedResult,
        OwnerNs
      >;
    }
  >;
  include<
    RelName extends VariantAwareIncludeRelationNames<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >,
    RelationOwner extends string = IncludeRelationOwner<
      TContract,
      ModelName,
      State['variantValue'],
      RelName,
      State['nsId']
    > &
      string,
    OwnerNs extends string = IncludeRelationOwnerNamespace<
      TContract,
      ModelName,
      State['variantValue'],
      RelName,
      State['nsId']
    >,
    Target extends CollectionTarget = RelationTarget<TContract, RelationOwner, RelName, OwnerNs>,
    RelatedRow = SimplifyDeep<
      CollectionTargetRow<TContract, Target['model'], Target['namespace'], Target['variantValue']>
    >,
    IsToMany extends boolean = IsToManyRelation<TContract, RelationOwner, RelName, OwnerNs>,
    RefinedResult extends IncludeRefinementResult<
      Target['model'],
      IsToMany
    > = IncludeRefinementCollectionResult<Target['model']> & HasRow<RelatedRow>,
  >(
    relationName: RelName,
    refineFn?: (
      collection: IncludeRefinementCollection<
        TContract,
        Target['model'],
        RelatedRow,
        RelatedTypeState<Target['variantValue']>,
        IsToMany
      >,
    ) => RefinedResult,
  ): Collection<
    TContract,
    ModelName,
    SimplifyDeep<
      Row & {
        [K in RelName]: IncludeRefinementValue<
          TContract,
          RelationOwner,
          K,
          RelatedRow,
          RefinedResult,
          OwnerNs
        >;
      }
    >,
    CollectionTypeStateOf<this>
  > {
    const relation = resolveIncludeRelation(
      this.contract,
      this.namespaceId,
      this.modelName,
      relationName,
      this.state.variantValue,
    );

    const child = createIncludeTables(this.contract, this.state.tables, relation);
    let nestedState = narrowedToVariant(
      this.contract,
      relation.relatedNamespaceId,
      relation.relatedModelName,
      emptyState(child.tables),
      relation.relatedVariantValue,
    );
    let adoptedScope = child.tables.scope;
    let scalarSelector: IncludeScalar<unknown> | undefined;
    let combineBranches: Readonly<Record<string, IncludeCombineBranch>> | undefined;

    if (refineFn) {
      const nestedCollection = this.#createCollection<
        Target['model'],
        RelatedRow,
        RelatedTypeState<Target['variantValue']>
      >(
        blindCast<Target['model'], 'resolved include target matches the type-level relation owner'>(
          relation.relatedModelName,
        ),
        {
          tableName: relation.relatedTableName,
          namespaceId: relation.relatedNamespaceId,
          state: nestedState,
          includeRefinementMode: true,
        },
      );
      const refined = refineFn(nestedCollection);
      if (isIncludeScalar(refined)) {
        if (isToOneCardinality(relation.cardinality)) {
          throw ormError(
            'ORM.INCLUDE_UNSUPPORTED',
            `include('${relationName}') scalar aggregations are only supported for to-many relations`,
            { meta: { relation: relationName, kind: 'scalar' } },
          );
        }
        adoptedScope = refined.state.tables.scope;
        scalarSelector = refined;
        nestedState = refined.state;
      } else if (isIncludeCombine(refined)) {
        if (isToOneCardinality(relation.cardinality)) {
          throw ormError(
            'ORM.INCLUDE_UNSUPPORTED',
            `include('${relationName}') combine() is only supported for to-many relations`,
            { meta: { relation: relationName, kind: 'combine' } },
          );
        }
        combineBranches = refined.branches;
      } else if (isCollectionStateCarrier(refined)) {
        adoptedScope = refined.state.tables.scope;
        nestedState = refined.state;
      } else {
        throw ormError(
          'ORM.INCLUDE_INVALID',
          `include('${relationName}') refinement must return a collection, include scalar selector, or combine() descriptor`,
          { meta: { relation: relationName } },
        );
      }
    }

    const includeExpr: IncludeExpr = {
      relationName,
      alias: includeAlias(this.contract, this.state.tables, this.state.includes, relationName),
      relatedModelName: relation.relatedModelName,
      relatedNamespaceId: relation.relatedNamespaceId,
      relatedTableName: relation.relatedTableName,
      ...ifDefined('localVariantValue', relation.localVariantValue),
      ...ifDefined('targetVariantValue', relation.targetVariantValue),
      targetColumns: relation.targetColumns,
      localColumns: relation.localColumns,
      cardinality: relation.cardinality,
      ...ifDefined('through', relation.through),
      ...ifDefined('junction', child.junction),
      nested: nestedState,
      scalar: scalarSelector,
      combine: combineBranches,
    };

    return this.#cloneWithRow<
      SimplifyDeep<
        Row & {
          [K in RelName]: IncludeRefinementValue<
            TContract,
            RelationOwner,
            K,
            RelatedRow,
            RefinedResult,
            OwnerNs
          >;
        }
      >,
      CollectionTypeStateOf<this>
    >({
      tables: { ...this.state.tables, scope: adoptedScope },
      includes: [...this.state.includes, includeExpr],
    });
  }

  /**
   * Project the row down to a subset of scalar fields. Previously
   * included relations are preserved on the resulting row shape; only
   * scalar columns are narrowed.
   *
   * ```typescript
   * const summaries = await db.orm.User.select('id', 'email').all();
   * // typeof summaries[number] === { id: ...; email: ... }
   *
   * for await (const row of db.orm.User.select('id', 'email').all()) {
   *   console.log(row.id, row.email);
   * }
   * ```
   */
  select<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
    S extends CollectionTypeState = State,
    R = Row,
  >(
    this: HasTypeState<S> & HasRow<R>,
    ...fields: Fields
  ): Collection<
    TContract,
    ModelName,
    SimplifyDeep<
      Pick<
        CollectionFieldsRow<TContract, ModelName, State['variantValue'], State['nsId']>,
        Fields[number]
      > &
        IncludedRelationsForRow<TContract, ModelName, R, State['nsId'], State['variantValue']>
    >,
    S
  >;
  select<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
  >(
    ...fields: Fields
  ): Collection<
    TContract,
    ModelName,
    SimplifyDeep<
      Pick<
        CollectionFieldsRow<TContract, ModelName, State['variantValue'], State['nsId']>,
        Fields[number]
      > &
        IncludedRelationsForRow<TContract, ModelName, Row, State['nsId'], State['variantValue']>
    >,
    State
  >;
  select<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
  >(
    ...fields: Fields
  ): Collection<
    TContract,
    ModelName,
    SimplifyDeep<
      Pick<
        CollectionFieldsRow<TContract, ModelName, State['variantValue'], State['nsId']>,
        Fields[number]
      > &
        IncludedRelationsForRow<TContract, ModelName, Row, State['nsId'], State['variantValue']>
    >,
    State
  > {
    const selectedFields = mapSelectedFieldsToColumns(
      this.contract,
      this.namespaceId,
      this.modelName,
      this.state.tables,
      this.state.variantValue,
      fields,
    );

    return this.#cloneWithRow<
      SimplifyDeep<
        Pick<
          CollectionFieldsRow<TContract, ModelName, State['variantValue'], State['nsId']>,
          Fields[number]
        > &
          IncludedRelationsForRow<TContract, ModelName, Row, State['nsId'], State['variantValue']>
      >,
      State
    >({
      selectedFields,
    });
  }

  /**
   * Append an `ORDER BY` clause. Pass a single selector callback or an
   * array of callbacks; each receives a typed model accessor whose
   * columns expose `.asc()` and `.desc()`. Multiple calls append to the
   * existing list (left-to-right ordering preserved).
   *
   * Calling `orderBy(...)` unlocks `cursor(...)` and `distinctOn(...)`,
   * which both require a defined sort order.
   *
   * ```typescript
   * const newest = await db.orm.User.orderBy((u) => u.createdAt.desc()).all();
   *
   * const byName = await db.orm.User
   *   .orderBy([(u) => u.lastName.asc(), (u) => u.firstName.asc()])
   *   .all();
   * ```
   */
  orderBy<Self extends WithoutUniqueFilter<Self>>(
    this: Self,
    selection:
      | OrderBySelector<TContract, ModelName, State['variantValue'], State['nsId']>
      | ReadonlyArray<OrderBySelector<TContract, ModelName, State['variantValue'], State['nsId']>>,
  ): Ordered<Self>;
  orderBy<Self extends HasNoUniqueFilter>(
    this: Self,
    selection:
      | OrderBySelector<TContract, ModelName, State['variantValue'], State['nsId']>
      | ReadonlyArray<OrderBySelector<TContract, ModelName, State['variantValue'], State['nsId']>>,
  ): Ordered<Self>;
  orderBy(
    selection:
      | OrderBySelector<TContract, ModelName, State['variantValue'], State['nsId']>
      | ReadonlyArray<OrderBySelector<TContract, ModelName, State['variantValue'], State['nsId']>>,
  ): Ordered<this> {
    const tables = withScopeCopy(this.state.tables);
    const accessor = createModelAccessor<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >(this.ctx.context, this.namespaceId, this.modelName, tables, this.state.variantValue);
    const tools = this.#callbackTools(tables);
    const selectors = Array.isArray(selection) ? selection : [selection];
    const nextOrders = selectors.map((selector) => selector(accessor, tools));
    const existing = this.state.orderBy ?? [];
    return this.#cloneSelf<HasOrderBy>({
      tables,
      orderBy: [...existing, ...nextOrders],
    });
  }

  /**
   * Switch to grouped-aggregate mode. Returns a `GroupedCollection`
   * whose `.aggregate(...)` terminal produces one row per group with
   * the chosen key columns plus the requested aggregates.
   *
   * ```typescript
   * const stats = await db.orm.Post
   *   .where({ published: true })
   *   .groupBy('userId')
   *   .aggregate((agg) => ({ count: agg.count(), totalViews: agg.sum('views') }));
   * // [{ userId: 1, count: 3, totalViews: 120 }, ...]
   * ```
   */
  groupBy<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
    Self extends HasNoUniqueFilter = HasNoUniqueFilter,
  >(
    this: Self,
    ...fields: Fields
  ): GroupedCollection<TContract, ModelName, Fields, State['nsId'], false, State['variantValue']>;
  groupBy<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
  >(
    ...fields: Fields
  ): GroupedCollection<TContract, ModelName, Fields, State['nsId'], false, State['variantValue']> {
    assertLockCompatible(this.state, 'groupBy');
    const groupByColumns = mapFieldsToColumnRefs(
      this.contract,
      this.namespaceId,
      this.modelName,
      this.state.tables,
      this.state.variantValue,
      fields,
    );

    return new GroupedCollection(this.ctx, this.modelName, {
      tableName: this.tableName,
      namespaceId: this.namespaceId,
      preGroupState: this.state,
      groupByFields: [...fields],
      groupByColumns,
      havingFilters: [],
      postGroup: emptyGroupPagingState(),
    });
  }

  /**
   * Produce multiple named sub-views of a to-many relation in a
   * single `include(...)`. Each branch is either another refined
   * collection (mapped to a row array on the parent) or a scalar
   * reducer such as `count()`/`sum(...)`. Only valid inside an
   * `include(...)` refinement callback for to-many relations.
   *
   * ```typescript
   * const users = await db.orm.User.include('posts', (posts) =>
   *   posts.combine({
   *     recent: posts.where({ published: true }).limit(3),
   *     total: posts.count(),
   *     averageViews: posts.avg('views'),
   *   }),
   * ).all();
   * // each user row: {
   * //   ...user,
   * //   posts: { recent: Post[]; total: number; averageViews: number | null };
   * // }
   * ```
   */
  combine<
    Spec extends Record<
      string,
      IncludeRefinementCollectionResult<ModelName> | IncludeScalar<unknown>
    >,
  >(
    spec: Spec,
  ): IncludeCombine<{
    [K in keyof Spec]: Spec[K] extends IncludeScalar<infer ScalarResult>
      ? ScalarResult
      : Spec[K] extends HasRow
        ? CollectionRowOf<Spec[K]>[]
        : never;
  }> {
    this.#assertIncludeRefinementMode('combine()');

    const branches: Record<string, IncludeCombineBranch> = {};
    for (const [name, value] of Object.entries(spec)) {
      if (isIncludeScalar(value)) {
        branches[name] = {
          kind: 'scalar',
          selector: value,
        };
        continue;
      }

      if (isCollectionStateCarrier(value)) {
        branches[name] = {
          kind: 'rows',
          state: value.state,
        };
        continue;
      }

      throw ormError('ORM.INCLUDE_INVALID', `include().combine() branch "${name}" is invalid`, {
        meta: { branch: name },
      });
    }

    return createIncludeCombine<{
      [K in keyof Spec]: Spec[K] extends IncludeScalar<infer ScalarResult>
        ? ScalarResult
        : Spec[K] extends HasRow
          ? CollectionRowOf<Spec[K]>[]
          : never;
    }>(branches);
  }

  /**
   * Resume pagination from a known cursor position. Requires a prior
   * `orderBy(...)` so the cursor has a stable basis; provide a value
   * for every column referenced by the active `orderBy(...)` so each
   * ordered axis has a defined boundary.
   *
   * ```typescript
   * const page1 = await db.orm.Post
   *   .orderBy((p) => p.createdAt.desc())
   *   .limit(20)
   *   .all();
   *
   * const last = page1[page1.length - 1]!;
   * const page2 = await db.orm.Post
   *   .orderBy((p) => p.createdAt.desc())
   *   .cursor({ createdAt: last.createdAt })
   *   .limit(20)
   *   .all();
   * ```
   */
  cursor<Self extends HasOrderBy & WithoutUniqueFilter<Self>, Given extends object>(
    this: Self,
    cursorValues: CheckedFilter<
      Given,
      CursorValues<TContract, ModelName, State['nsId'], State['variantValue']>,
      'this value may be undefined; if it is required, check it before the query; for the first page, which has no cursor, use with()'
    >,
  ): Self;
  cursor<Self extends HasOrderBy & HasNoUniqueFilter, Given extends object>(
    this: Self,
    cursorValues: CheckedFilter<
      Given,
      CursorValues<TContract, ModelName, State['nsId'], State['variantValue']>,
      'this value may be undefined; if it is required, check it before the query; for the first page, which has no cursor, use with()'
    >,
  ): Self;
  cursor(
    cursorValues: Partial<
      Record<
        keyof CollectionFieldsRow<TContract, ModelName, State['variantValue'], State['nsId']> &
          string,
        unknown
      >
    >,
  ): this {
    assertCursorCompatibleOrder(this.state.orderBy);
    const mappedCursor = mapCursorValuesToColumns(
      this.contract,
      this.namespaceId,
      this.modelName,
      this.state.tables,
      this.state.variantValue,
      cursorValues,
    );

    if (Object.keys(mappedCursor).length === 0) {
      return this;
    }

    return this.#cloneSelf({
      cursor: mappedCursor,
    });
  }

  /**
   * Emit `SELECT DISTINCT` keyed on the given fields. Replaces any
   * previous `distinct(...)` / `distinctOn(...)` selection.
   *
   * ```typescript
   * const groups = await db.orm.User.distinct('country', 'role').all();
   * ```
   */
  distinct<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
    Self extends WithoutUniqueFilter<Self>,
  >(this: Self, ...fields: Fields): Self;
  distinct<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
    Self extends HasNoUniqueFilter,
  >(this: Self, ...fields: Fields): Self;
  distinct<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
  >(...fields: Fields): this {
    const distinctFields = mapFieldsToColumnRefs(
      this.contract,
      this.namespaceId,
      this.modelName,
      this.state.tables,
      this.state.variantValue,
      fields,
    );

    return this.#cloneSelf({
      distinct: distinctFields,
      distinctOn: undefined,
    });
  }

  /**
   * Emit `SELECT DISTINCT ON (fields)` — keep the first row per
   * distinct key according to the current `orderBy(...)`. Requires a
   * prior `orderBy(...)`; replaces any previous `distinct(...)` /
   * `distinctOn(...)` selection.
   *
   * Requires the `db.distinctOn` capability.
   *
   * ```typescript
   * // Latest post per user:
   * const latestPerUser = await db.orm.Post
   *   .orderBy([(p) => p.userId.asc(), (p) => p.createdAt.desc()])
   *   .distinctOn('userId')
   *   .all();
   * ```
   */
  distinctOn<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
    Self extends HasOrderBy & WithoutUniqueFilter<Self>,
  >(
    this: Self,
    ...fields: HasCapabilities<TContract['requiredCapabilities'], 'db.distinctOn'> extends true
      ? Fields
      : never
  ): Self;
  distinctOn<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
    Self extends HasOrderBy & HasNoUniqueFilter,
  >(
    this: Self,
    ...fields: HasCapabilities<TContract['requiredCapabilities'], 'db.distinctOn'> extends true
      ? Fields
      : never
  ): Self;
  distinctOn<
    Fields extends readonly [
      CollectionFieldName<TContract, ModelName, State>,
      ...CollectionFieldName<TContract, ModelName, State>[],
    ],
  >(
    ...fields: HasCapabilities<TContract['requiredCapabilities'], 'db.distinctOn'> extends true
      ? Fields
      : never
  ): this {
    assertDistinctOnCapability(this.contract, 'distinctOn');
    assertDistinctOnCompatibleOrder(this.state.orderBy, fields.length);
    const distinctOnFields = mapFieldsToColumnRefs(
      this.contract,
      this.namespaceId,
      this.modelName,
      this.state.tables,
      this.state.variantValue,
      fields,
    );

    return this.#cloneSelf({
      distinct: undefined,
      distinctOn: distinctOnFields,
    });
  }

  /**
   * Lock the selected rows of this model with `FOR UPDATE` until the transaction ends.
   *
   * Requires the `db.forUpdate` and `db.lockOf` capabilities, because the lock always names the model's table with `OF`.
   *
   * ```typescript
   * const job = await tx.orm.Job.where({ state: 'queued' }).limit(1).forUpdate({ skipLocked: true }).first();
   * ```
   */
  forUpdate<Self>(
    this: Self,
    ...options: LockMethodArgs<TContract['requiredCapabilities'], 'forUpdate'>
  ): Self;
  forUpdate(...options: LockMethodArgs<TContract['requiredCapabilities'], 'forUpdate'>): this {
    return this.#lock('forUpdate', options[0]);
  }

  /**
   * Lock the selected rows of this model with `FOR NO KEY UPDATE` until the transaction ends. Unlike `forUpdate`, it does not block foreign-key checks from rows that reference them.
   *
   * Requires the `db.forNoKeyUpdate` and `db.lockOf` capabilities, because the lock always names the model's table with `OF`.
   */
  forNoKeyUpdate<Self>(
    this: Self,
    ...options: LockMethodArgs<TContract['requiredCapabilities'], 'forNoKeyUpdate'>
  ): Self;
  forNoKeyUpdate(
    ...options: LockMethodArgs<TContract['requiredCapabilities'], 'forNoKeyUpdate'>
  ): this {
    return this.#lock('forNoKeyUpdate', options[0]);
  }

  /**
   * Lock the selected rows of this model with `FOR SHARE` until the transaction ends; other transactions may share-lock them but not write them.
   *
   * Requires the `db.forShare` and `db.lockOf` capabilities, because the lock always names the model's table with `OF`.
   */
  forShare<Self>(
    this: Self,
    ...options: LockMethodArgs<TContract['requiredCapabilities'], 'forShare'>
  ): Self;
  forShare(...options: LockMethodArgs<TContract['requiredCapabilities'], 'forShare'>): this {
    return this.#lock('forShare', options[0]);
  }

  /**
   * Lock the selected rows of this model with `FOR KEY SHARE` until the transaction ends; only deletes and key changes are blocked.
   *
   * Requires the `db.forKeyShare` and `db.lockOf` capabilities, because the lock always names the model's table with `OF`.
   */
  forKeyShare<Self>(
    this: Self,
    ...options: LockMethodArgs<TContract['requiredCapabilities'], 'forKeyShare'>
  ): Self;
  forKeyShare(...options: LockMethodArgs<TContract['requiredCapabilities'], 'forKeyShare'>): this {
    return this.#lock('forKeyShare', options[0]);
  }

  /**
   * Apply `LIMIT n`. Replaces any previous limit set on this collection.
   *
   * ```typescript
   * const firstTen = await db.orm.User.orderBy((u) => u.id.asc()).limit(10).all();
   * ```
   */
  limit<Self extends WithoutUniqueFilter<Self>>(
    this: Self,
    n: number | TraitExpression<readonly ['numeric'], false, ExtractCodecTypes<TContract>>,
  ): Self;
  limit<Self extends HasNoUniqueFilter>(
    this: Self,
    n: number | TraitExpression<readonly ['numeric'], false, ExtractCodecTypes<TContract>>,
  ): Self;
  limit(
    n: number | TraitExpression<readonly ['numeric'], false, ExtractCodecTypes<TContract>>,
  ): this {
    return this.#cloneSelf({ limit: typeof n === 'number' ? n : toExpr(n) });
  }

  /**
   * Apply `OFFSET n`. Replaces any previous offset set on this collection.
   *
   * ```typescript
   * const page2 = await db.orm.User
   *   .orderBy((u) => u.id.asc())
   *   .offset(10)
   *   .limit(10)
   *   .all();
   * ```
   */
  offset<Self extends WithoutUniqueFilter<Self>>(
    this: Self,
    n: number | TraitExpression<readonly ['numeric'], false, ExtractCodecTypes<TContract>>,
  ): Self;
  offset<Self extends HasNoUniqueFilter>(
    this: Self,
    n: number | TraitExpression<readonly ['numeric'], false, ExtractCodecTypes<TContract>>,
  ): Self;
  offset(
    n: number | TraitExpression<readonly ['numeric'], false, ExtractCodecTypes<TContract>>,
  ): this {
    return this.#cloneSelf({ offset: typeof n === 'number' ? n : toExpr(n) });
  }

  /**
   * Read terminal: execute the query and stream every matching row.
   *
   * The returned `AsyncIterableResult<Row>` is BOTH a thenable that
   * resolves to `Row[]` (so `await` collects all rows into an array)
   * AND an async iterable (so `for await` streams rows as they
   * arrive, without buffering the whole result set in memory). Pick
   * whichever fits the caller. A single result can only be consumed
   * once.
   *
   * Queries without `include(...)` stream rows as the driver yields them (drivers that cannot
   * expose a cursor buffer internally first). Queries with `include(...)` read the whole parent
   * result set into memory before yielding the first row.
   *
   * ```typescript
   * // Thenable — collect to an array:
   * const users = await db.orm.User.all();
   * for (const user of users) console.log(user.id);
   *
   * // Async iterable — stream rows as they arrive:
   * for await (const user of db.orm.User.all()) {
   *   console.log(user.id);
   * }
   * ```
   *
   * Accepts an optional `configure` callback that receives a `MetaBuilder<'read'>` so the caller can attach typed user annotations to the call. `meta.annotate(...)` enforces applicability at the type level and at runtime. Every terminal method runs as one `orm-call` activity that carries the annotations; the statements it sends carry none.
   *
   * ```typescript
   * await db.orm.User.all((meta) => meta.annotate(cacheAnnotation({ key: 'users' })));
   * ```
   */
  all<Self extends HasRow<this[typeof RowType]> & HasNoUniqueFilter>(
    this: Self,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): AsyncIterableResult<CollectionRowOf<Self>>;
  all<Self extends HasNoUniqueFilter>(
    this: Self,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): AsyncIterableResult<CollectionRowOf<this>>;
  all(configure?: (meta: MetaBuilder<'read'>) => void): AsyncIterableResult<unknown> {
    const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'all');
    const query = describeCollectionRead<Row>(this.#descriptionOptions());
    return streamOrmCall(
      this.ctx.runtime,
      this.#readCall('all', annotations, query.hashInput, ormResults.rows),
      query.rows,
    );
  }

  get prepared(): PreparedCollection<
    TContract,
    ModelName,
    CollectionRowOf<this>,
    CollectionTypeStateOf<this>
  > {
    const prepared: Pick<
      PreparedCollection<TContract, ModelName, Row, State>,
      'aggregate' | 'all'
    > & {
      first(...args: FirstArguments): Preparable<Record<string, unknown>, Promise<Row | null>>;
      firstOrThrow(...args: FirstArguments): Preparable<Record<string, unknown>, Promise<Row>>;
    } = {
      aggregate: (fn, configure) => this.#preparedAggregate(fn, configure),
      all: (configure) => {
        assertPreparableIncludes(this.contract, this.state, 'all');
        const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'all');
        const description = describeCollectionRows<Row>(this.#descriptionOptions());
        return asPreparedOrmCall(
          description,
          preparedRowsCall('all', annotations, description.consume),
        );
      },
      first: (...args) => {
        assertPreparableIncludes(this.contract, this.state, 'first');
        const [, configure] = args;
        const scoped = this.#forFirst('first', args);
        const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'first');
        const description = describeCollectionFirst<Row>(scoped.#descriptionOptions());
        return asPreparedOrmCall(
          description,
          preparedValueCall('first', annotations, description.consume, ormResults.rowOrNull<Row>),
        );
      },
      firstOrThrow: (...args) => {
        assertPreparableIncludes(this.contract, this.state, 'firstOrThrow');
        const [, configure] = args;
        const scoped = this.#forFirst('firstOrThrow', args);
        const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'firstOrThrow');
        const description = describeCollectionFirstOrThrow<Row>(scoped.#descriptionOptions());
        return asPreparedOrmCall(
          description,
          preparedValueCall('firstOrThrow', annotations, description.consume, ormResults.row<Row>),
        );
      },
    };
    return blindCast<
      PreparedCollection<TContract, ModelName, CollectionRowOf<this>, CollectionTypeStateOf<this>>,
      'the row this collection reads is the row its type carries; first and firstOrThrow have one implementation for all their overloads; the row and type-state members exist only in the type'
    >(prepared);
  }

  #preparedAggregate<Spec extends AggregateSpec>(
    fn: (
      aggregate: AggregateBuilder<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => Spec,
    configure: ((meta: MetaBuilder<'read'>) => void) | undefined,
  ): Preparable<Record<string, unknown>, Promise<AggregateResult<Spec>>> {
    const description = this.#describeAggregate(fn);
    const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'aggregate');
    return asPreparedOrmCall(
      description,
      preparedValueCall(
        'aggregate',
        annotations,
        description.consume,
        ormResults.row<AggregateResult<Spec>>,
      ),
    );
  }

  #descriptionOptions() {
    return {
      context: this.ctx.context,
      state: this.state,
      modelName: this.modelName,
      namespaceId: this.namespaceId,
    };
  }

  #forFirst(method: 'first' | 'firstOrThrow', args: FirstArguments) {
    const [filter] = args;
    if (filter === undefined && args.length !== 1) return this.limit(1);
    if (typeof filter !== 'function') {
      assertFilter(filter, { model: this.#addressedModelName(), method });
    }
    const given = blindCast<
      WhereInput<TContract, State['nsId'], ModelName, State['variantValue']>,
      'an argument that was passed is a function or a filter object'
    >(filter);
    oneRowCalls.set(this, method);
    try {
      return (typeof given === 'function' ? this.where(given) : this.where(given)).limit(1);
    } finally {
      oneRowCalls.delete(this);
    }
  }

  #readCall<Result>(
    method: string,
    annotations: Annotations | undefined,
    hashInput: CallHashInput,
    accepts: (value: unknown) => value is Result,
  ): OrmCall<Result> {
    return { method, annotations, hashInput, accepts };
  }

  #writeCall<Result>(
    method: string,
    annotations: Annotations | undefined,
    accepts: (value: unknown) => value is Result,
  ): OrmCall<Result> {
    return {
      method,
      annotations,
      hashInput: modelHashInput(this.namespaceId, this.modelName),
      accepts,
    };
  }

  #on(queryable: CollectionQueryable): CallContext<TContract> {
    return { ...this.ctx, runtime: queryable };
  }

  /**
   * Read terminal: return the first matching row, or `null` if none
   * match. Optionally accepts a filter (callback or shorthand object)
   * followed by a `configure` callback for typed read annotations.
   *
   * To attach annotations without further narrowing, pass `undefined`
   * as the filter (or chain `.where(...)` first):
   *
   * ```typescript
   * // No filter — first row in the collection:
   * const someone = await db.orm.User.first();
   *
   * // Shorthand filter:
   * const alice = await db.orm.User.first({ email: 'alice@example.com' });
   *
   * // Callback filter:
   * const old = await db.orm.User.first((u) => u.age.gt(60));
   *
   * // Annotate without filtering further:
   * await db.orm.User.first(undefined, (meta) =>
   *   meta.annotate(cacheAnnotation({})),
   * );
   * ```
   */
  async first<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Promise<CollectionRowOf<Self> | null>;
  async first<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Promise<CollectionRowOf<Self> | null>;
  async first<Self extends HasRow<this[typeof RowType]>>(
    this: Self,
    filter: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self> | null>;
  async first(
    filter: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<this> | null>;
  async first<Self extends HasRow<this[typeof RowType]>>(
    this: Self,
  ): Promise<CollectionRowOf<Self> | null>;
  async first<Self extends HasRow>(
    this: Self,
    filter: undefined,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self> | null>;
  async first<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self> | null>;
  async first<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self> | null>;
  async first<Given>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null',
      'the filter may be undefined; check it before the query, or call first() without an argument to read the first row',
      (
        model: VariantAwareModelAccessor<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
        tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
      ) =>
        | WhereCallbackResult<TContract>
        | 'the function must return a condition; if the filter is optional, move the test into with()'
    >,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<this> | null>;
  async first(): Promise<CollectionRowOf<this> | null>;
  async first(...args: FirstArguments): Promise<unknown> {
    const [, configure] = args;
    const scoped = this.#forFirst('first', args);
    const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'first');
    const query = describeCollectionRead<Row>(scoped.#descriptionOptions());
    return runOrmCall(
      this.ctx.runtime,
      this.#readCall('first', annotations, query.hashInput, ormResults.rowOrNull<Row>),
      (queryable) => consumeFirstRow(query.rows(queryable)),
    );
  }

  async firstOrThrow<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Promise<CollectionRowOf<Self>>;
  async firstOrThrow<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Promise<CollectionRowOf<Self>>;
  async firstOrThrow<Self extends HasRow<this[typeof RowType]>>(
    this: Self,
    filter: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self>>;
  async firstOrThrow(
    filter: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<this>>;
  async firstOrThrow<Self extends HasRow<this[typeof RowType]>>(
    this: Self,
  ): Promise<CollectionRowOf<Self>>;
  async firstOrThrow<Self extends HasRow>(
    this: Self,
    filter: undefined,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self>>;
  async firstOrThrow<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self>>;
  async firstOrThrow<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<Self>>;
  async firstOrThrow<Given>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null',
      'the filter may be undefined; check it before the query, or call first() without an argument to read the first row',
      (
        model: VariantAwareModelAccessor<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
        tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
      ) =>
        | WhereCallbackResult<TContract>
        | 'the function must return a condition; if the filter is optional, move the test into with()'
    >,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<CollectionRowOf<this>>;
  async firstOrThrow(): Promise<CollectionRowOf<this>>;
  async firstOrThrow(...args: FirstArguments): Promise<unknown> {
    const [, configure] = args;
    const scoped = this.#forFirst('firstOrThrow', args);
    const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'firstOrThrow');
    const query = describeCollectionRead<Row>(scoped.#descriptionOptions());
    return runOrmCall(
      this.ctx.runtime,
      this.#readCall('firstOrThrow', annotations, query.hashInput, ormResults.row<Row>),
      (queryable) => query.rows(queryable).firstOrThrow(),
    );
  }

  /**
   * Read terminal: run an aggregate query (count, sum, avg, min, max)
   * built via the `AggregateBuilder` callback. Returns one object
   * with the requested aggregate values keyed by the aliases supplied
   * in the spec.
   *
   * ```typescript
   * const stats = await db.orm.Post
   *   .where({ published: true })
   *   .aggregate((agg) => ({
   *     total: agg.count(),
   *     averageViews: agg.avg('views'),
   *     maxViews: agg.max('views'),
   *   }));
   * // { total: 42, averageViews: 17.3, maxViews: 9001 }
   * ```
   *
   * Accepts an optional `configure` callback that receives a
   * `MetaBuilder<'read'>` for attaching typed annotations to the call.
   */
  async aggregate<Spec extends AggregateSpec, Self extends HasNoUniqueFilter = HasNoUniqueFilter>(
    this: Self,
    fn: (
      aggregate: AggregateBuilder<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => Spec,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<AggregateResult<Spec>>;
  async aggregate<Spec extends AggregateSpec>(
    fn: (
      aggregate: AggregateBuilder<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => Spec,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Promise<AggregateResult<Spec>> {
    const description = this.#describeAggregate(fn);
    const annotations = this.#collectAnnotationsFromMeta(configure, 'read', 'aggregate');
    return runOrmCall(
      this.ctx.runtime,
      this.#readCall(
        'aggregate',
        annotations,
        planHashInput(() => description.plan),
        ormResults.row<AggregateResult<Spec>>,
      ),
      (queryable) => runQuery(queryable, description),
    );
  }

  #describeAggregate<Spec extends AggregateSpec>(
    fn: (
      aggregate: AggregateBuilder<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => Spec,
  ): Preparable<Record<string, unknown>, Promise<AggregateResult<Spec>>> {
    assertLockCompatible(this.state, 'aggregate');
    const aggregateSpec = fn(
      createAggregateBuilder<TContract, ModelName, State['nsId'], State['variantValue']>(
        this.contract,
        this.ctx.context.aggregateDescriptors,
        this.namespaceId,
        this.modelName,
        { tables: this.state.tables, variantValue: this.state.variantValue },
      ),
    );
    const entries = Object.entries(aggregateSpec);
    if (entries.length === 0) {
      throw ormError(
        'ORM.AGGREGATE_SELECTOR_MISSING',
        'aggregate() requires at least one aggregation selector',
        { meta: { method: 'aggregate', model: this.#addressedModelName() } },
      );
    }

    for (const [alias, selector] of entries) {
      if (!isAggregateSelector(selector)) {
        throw ormError(
          'ORM.AGGREGATE_SELECTOR_INVALID',
          `aggregate() selector "${alias}" is invalid`,
          {
            meta: { method: 'aggregate', model: this.#addressedModelName(), alias },
          },
        );
      }
    }

    const compiled = compileAggregate(
      this.contract,
      this.ctx.context.aggregateDescriptors,
      this.state,
      aggregateSpec,
      this.modelName,
    );
    const results = entries.map(([alias, selector]) => {
      const resolved = resolveAggregate({
        aggregates: this.ctx.context.aggregateDescriptors,
        contract: this.contract,
        ...storageOfColumn(this.state.tables, selector.column),
        fn: selector.fn,
        column: selector.column?.column,
      });
      return {
        alias,
        resolved,
        codec: this.ctx.context.contractCodecs.forCodecRef(resolved.codec),
      };
    });
    return {
      plan: compiled,
      async consume(source) {
        const rows = await source.toArray();
        const row = rows[0] ?? {};
        const result = Object.fromEntries(
          await Promise.all(
            results.map(async ({ alias, resolved, codec }) => {
              const value = Object.hasOwn(row, alias) ? row[alias] : undefined;
              return [alias, value ?? (await emptyAggregateResult(resolved, codec))];
            }),
          ),
        );
        return blindCast<
          AggregateResult<Spec>,
          "aliases are the aggregateSpec's own keys; values decoded by the projection codecs the same spec resolved"
        >(result);
      },
    };
  }

  /**
   * Write terminal: insert one row and return it (with any configured
   * `select(...)` / `include(...)` projections applied to the returned
   * shape).
   *
   * Related rows can be created or linked through relation callbacks on any relation: to-one
   * (1:1, N:1), to-many (1:N), and many-to-many (N:M, written through the junction table). The
   * callback receives a mutator exposing `create(...)` and `connect(...)`; `disconnect(...)` is
   * only supported in nested `updateFirst(...)` mutations. To-one relations take a single row or
   * criterion.
   * N:M `create`/`connect` are unavailable when the junction has required columns the relation API
   * cannot populate.
   *
   * ```typescript
   * // Simple insert:
   * const user = await db.orm.User.create({
   *   email: 'alice@example.com',
   *   name: 'Alice',
   * });
   *
   * // Nested create on a child-owned to-many relation:
   * const author = await db.orm.User.create({
   *   email: 'bob@example.com',
   *   posts: (posts) => posts.create([
   *     { title: 'Hello' },
   *     { title: 'World' },
   *   ]),
   * });
   *
   * // Connect a child-owned post to an existing parent author:
   * const reply = await db.orm.Post.create({
   *   title: 'Re: Hello',
   *   author: (author) => author.connect({ id: 1 }),
   * });
   * ```
   *
   * Accepts an optional `configure` callback that receives a `MetaBuilder<'write'>` for attaching typed annotations to the call, including when the input contains relation callbacks and the call sends several statements and a read-back.
   */
  async create<Self extends HasRow<this[typeof RowType]> & ModelNotReadFromAView>(
    this: Self,
    data: ResolvedCreateInput<TContract, ModelName, State['variantValue'], State['nsId']>,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<CollectionRowOf<Self>>;
  async create<Self extends HasRow<this[typeof RowType]> & ModelNotReadFromAView>(
    this: Self,
    data: ResolvedCreateInputWithRelations<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<CollectionRowOf<Self>>;
  async create(
    this: object & ModelNotReadFromAView,
    data:
      | ResolvedCreateInput<TContract, ModelName, State['variantValue'], State['nsId']>
      | ResolvedCreateInputWithRelations<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<CollectionRowOf<this>>;
  async create(
    data:
      | ResolvedCreateInput<TContract, ModelName, State['variantValue'], State['nsId']>
      | ResolvedCreateInputWithRelations<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<unknown> {
    assertModelIsWritten(this.contract, this, 'create');
    assertLockCompatible(this.state, 'mutation');
    this.#assertCreatesThroughVariant('create');
    assertCreateIgnoresNothing(this.state, this.#addressedModelName(), 'create()');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'create');
    return runOrmCall(
      this.ctx.runtime,
      this.#writeCall('create', annotations, ormResults.row<Row>),
      (queryable) => this.#create(queryable, data),
    );
  }

  async #create(
    queryable: CollectionQueryable,
    data:
      | ResolvedCreateInput<TContract, ModelName, State['variantValue'], State['nsId']>
      | ResolvedCreateInputWithRelations<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
  ): Promise<Row> {
    const parsed = parseMutationInput(
      this.contract,
      this.namespaceId,
      this.modelName,
      blindCast<
        MutationCreateInput<Contract<SqlStorage>, string>,
        'create overload inputs are model-field records whose relation fields are callbacks'
      >(data),
      this.#relatedCollection,
      this.state.variantValue,
    );
    const rows = queryGraph<Row>(
      createGraph(this.#descriptionOptions(), parsed),
      this.#on(queryable),
      this.#descriptionOptions(),
    ).toArray();
    const [created] = await rows;
    if (created !== undefined) {
      return created;
    }

    throw ormError(
      'ORM.MUTATION_ROW_MISSING',
      `create() for model "${this.#addressedModelName()}" did not return a row`,
      { meta: { operation: 'create', model: this.#addressedModelName() } },
    );
  }

  /**
   * Write terminal: insert many rows and stream the inserted rows.
   *
   * The returned `AsyncIterableResult<Row>` is BOTH a thenable that
   * resolves to `Row[]` AND an async iterable that streams inserted
   * rows as they arrive. Use whichever shape fits the caller — but
   * only consume it once. Streaming is the default; some
   * driver/plan combinations may still buffer internally before
   * yielding.
   *
   * ```typescript
   * // Thenable — collect all inserted rows into an array:
   * const created = await db.orm.User.createAll([
   *   { email: 'a@example.com' },
   *   { email: 'b@example.com' },
   * ]);
   *
   * // Async iterable — stream inserted rows as they arrive:
   * for await (const row of db.orm.User.createAll(seedUsers)) {
   *   console.log('inserted', row.id);
   * }
   *
   * // Let the database skip rows that collide with a unique
   * // constraint; only the rows it inserted come back:
   * const inserted = await db.orm.User.createAll(seedUsers, {
   *   onConflict: 'skip',
   *   conflictOn: ['email'],
   * });
   * ```
   *
   * Accepts an optional `configure` callback that receives a
   * `MetaBuilder<'write'>` for attaching typed annotations to the
   * call. It may be passed in second position when there are no options.
   */
  createAll<Self extends HasRow<this[typeof RowType]> & ModelNotReadFromAView>(
    this: Self,
    data: readonly ResolvedScalarCreateInput<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >[],
    optionsOrConfigure?:
      | CreateConflictOptions<TContract, ModelName, State['nsId']>
      | WriteConfigure,
    configure?: WriteConfigure,
  ): AsyncIterableResult<CollectionRowOf<Self>>;
  createAll(
    this: object & ModelNotReadFromAView,
    data: readonly ResolvedScalarCreateInput<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >[],
    optionsOrConfigure?:
      | CreateConflictOptions<TContract, ModelName, State['nsId']>
      | WriteConfigure,
    configure?: WriteConfigure,
  ): AsyncIterableResult<CollectionRowOf<this>>;
  createAll(
    data: readonly ResolvedScalarCreateInput<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >[],
    optionsOrConfigure?:
      | CreateConflictOptions<TContract, ModelName, State['nsId']>
      | WriteConfigure,
    configure?: WriteConfigure,
  ): AsyncIterableResult<unknown> {
    assertModelIsWritten(this.contract, this, 'createAll');
    assertLockCompatible(this.state, 'mutation');
    this.#assertCreatesThroughVariant('createAll');
    assertCreateIgnoresNothing(this.state, this.#addressedModelName(), 'createAll()');
    const { options, configureCallback } = splitCreateArguments(optionsOrConfigure, configure);
    const conflictSkip = this.#resolveConflictSkip(options, 'createAll()');
    const annotations = this.#collectAnnotationsFromMeta(configureCallback, 'write', 'createAll');
    return streamOrmCall(
      this.ctx.runtime,
      this.#writeCall('createAll', annotations, ormResults.rows<Row>),
      this.#createAllRows(data, conflictSkip),
    );
  }

  #createAllRows(
    data: readonly ResolvedScalarCreateInput<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >[],
    conflictSkip?: InsertConflictSkip,
  ): (queryable: CollectionQueryable) => AsyncIterableResult<Row> {
    if (data.length === 0) {
      const generator = async function* (): AsyncGenerator<Row, void, unknown> {};
      return () => new AsyncIterableResult(generator());
    }

    const rows = blindCast<
      readonly Record<string, unknown>[],
      'resolved create inputs are model-field records for storage mapping'
    >(data);
    const ownTableVariant = ownTableVariantOf(this.#descriptionOptions());
    if (ownTableVariant) {
      const graph = createVariantGraph(
        this.#descriptionOptions(),
        ownTableVariant,
        rows.map((scalarData) => ({
          scalarData,
          relationMutations: [],
          variantRelationMutations: [],
        })),
        'createAll',
      );
      return (queryable) => queryGraph(graph, this.#on(queryable), this.#descriptionOptions());
    }

    const graph = createAllGraph(this.#descriptionOptions(), rows, conflictSkip, 'rows');
    return (queryable) => queryGraph(graph, this.#on(queryable), this.#descriptionOptions());
  }

  #resolveConflictSkip(
    options: CreateConflictOptions<TContract, ModelName, State['nsId']> | undefined,
    method: string,
  ): InsertConflictSkip | undefined {
    if (options === undefined) return undefined;
    const createAll = method === 'createAll()';
    if (!createAll) {
      this.#assertNotMtiVariant(method);
    }
    const [namespaceId, modelName] = addressedModel(
      this.contract,
      this.namespaceId,
      this.modelName,
      this.state.variantValue,
    );
    const { columns } = resolveConflict(
      this.contract,
      { action: method, modelName, meta: { method, model: modelName } },
      namespaceId,
      options,
      ['skip'],
      createAll
        ? variantInOwnTableOf(
            this.contract,
            this.namespaceId,
            this.modelName,
            this.state.variantValue,
          )
        : undefined,
    );
    return { columns };
  }

  #assertCreatesThroughVariant(method: CreateMethod): void {
    const { contract, modelName, namespaceId, state } = this;
    const { variantValue } = state;
    assertCreatesThroughVariant(contract, { modelName, namespaceId, variantValue }, method);
  }

  #assertNotMtiVariant(method: string): void {
    this.#refuseOnMtiVariant(
      method,
      `${method} is not supported for MTI variant "${this.#addressedModelName()}" on model "${this.modelName}". Use createAll() instead.`,
    );
  }

  #refuseOnMtiVariant(method: string, message: string): void {
    if (!ownTableVariantOf(this.#descriptionOptions())) return;
    throw ormError('ORM.OPERATION_UNSUPPORTED', message, {
      meta: {
        method,
        model: this.#addressedModelName(),
        variant: this.state.variantValue,
        variantModel: this.#addressedModelName(),
        reason: 'mti-variant',
      },
    });
  }

  /** The model's name for messages: the variant's, on a collection narrowed to one. */
  #addressedModelName(): string {
    return addressedName(this.contract, this.namespaceId, this.modelName, this.state.variantValue);
  }

  /**
   * Write terminal: insert many rows without materializing the
   * inserted rows, returning the number of rows the database reports
   * inserting.
   *
   * Prefer `createAll(...)` when you need the returned rows; prefer
   * this when you only need to know how many rows were inserted (the
   * compiled plan skips `RETURNING`).
   *
   * ```typescript
   * const inserted = await db.orm.User.createAndCount([
   *   { email: 'a@example.com' },
   *   { email: 'b@example.com' },
   * ]);
   * // inserted === 2
   *
   * // Let the database skip rows that collide with a unique
   * // constraint; the count is how many it actually inserted:
   * const added = await db.orm.User.createAndCount(seedUsers, {
   *   onConflict: 'skip',
   * });
   * ```
   *
   * Not supported on MTI variants — use `createAll(...)` instead.
   */
  async createAndCount(
    this: object & ModelNotReadFromAView,
    data: readonly ResolvedScalarCreateInput<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >[],
    optionsOrConfigure?:
      | CreateConflictOptions<TContract, ModelName, State['nsId']>
      | WriteConfigure,
    configure?: WriteConfigure,
  ): Promise<number>;
  async createAndCount(
    data: readonly ResolvedScalarCreateInput<
      TContract,
      ModelName,
      State['variantValue'],
      State['nsId']
    >[],
    optionsOrConfigure?:
      | CreateConflictOptions<TContract, ModelName, State['nsId']>
      | WriteConfigure,
    configure?: WriteConfigure,
  ): Promise<number> {
    assertModelIsWritten(this.contract, this, 'createAndCount');
    assertLockCompatible(this.state, 'mutation');
    this.#assertCreatesThroughVariant('createAndCount');
    assertCreateIgnoresNothing(this.state, this.#addressedModelName(), 'createAndCount()');
    const { options, configureCallback } = splitCreateArguments(optionsOrConfigure, configure);
    const conflictSkip = this.#resolveConflictSkip(options, 'createAndCount()');
    const annotations = this.#collectAnnotationsFromMeta(
      configureCallback,
      'write',
      'createAndCount',
    );
    const call = this.#writeCall('createAndCount', annotations, ormResults.count);

    if (data.length === 0) {
      return runOrmCall(this.ctx.runtime, call, async () => 0);
    }

    this.#assertNotMtiVariant('createAndCount()');

    const rows = blindCast<
      readonly Record<string, unknown>[],
      'resolved create-and-count inputs are model-field records for storage mapping'
    >(data);
    const graph = createAllGraph(this.#descriptionWithoutIncludes(), rows, conflictSkip, 'count');
    return this.#countCall(call, graph);
  }

  #countCall(call: OrmCall<number>, graph: Graph): Promise<number> {
    return runOrmCall(this.ctx.runtime, call, async (queryable) => {
      const stats = await executeGraph(graph, this.#on(queryable));
      return stats.affectedRows;
    });
  }

  /**
   * Write terminal: insert a row, or update the existing row on
   * conflict. Returns the resulting row (the inserted one or the
   * updated/existing one).
   *
   * `conflictOn` names the fields of the unique key that drives the
   * conflict resolution, in any order — omit it to use the model's
   * primary key. The row is found by the `create` values of those fields.
   *
   * ```typescript
   * // Insert-or-update on email uniqueness:
   * await db.orm.User.upsert({
   *   create: { email: 'alice@example.com', name: 'Alice' },
   *   update: { name: 'Alice (updated)' },
   *   conflictOn: ['email'],
   * });
   *
   * // Conditional create: with `update: {}` the row is returned whether it
   * // was inserted or already existed. When it already exists, the conflict
   * // clause assigns the first conflict column (on a polymorphic model, the
   * // discriminator) its own value, which is an update: update triggers
   * // fire, the row is locked until the transaction ends, the caller needs
   * // UPDATE privilege on the table, and the call fails if that column is
   * // generated. `conflictOn` must reference the
   * // constraint that makes the row "already exist"; omit it only when the
   * // conflict is on the primary key.
   * await db.orm.User.upsert({
   *   create: { email: 'alice@example.com', name: 'Alice' },
   *   update: {},
   *   conflictOn: ['email'],
   * });
   * ```
   *
   * After `variant(...)`, a key a row of another variant holds is refused with `ORM.VARIANT_KEY_CONFLICT`, and a variant stored in its own table is written in both tables. After `where()`, the row it writes must be inside the filter.
   */
  async upsert<Self extends HasRow<this[typeof RowType]> & ModelNotReadFromAView>(
    this: Self,
    input: {
      create: ResolvedScalarCreateInput<TContract, ModelName, State['variantValue'], State['nsId']>;
      update: ScalarUpdateInput<TContract, ModelName, State['nsId'], State['variantValue']>;
      conflictOn?: UniqueKeyFieldList<TContract, ModelName, State['nsId']>;
    },
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<CollectionRowOf<Self>>;
  async upsert(
    this: object & ModelNotReadFromAView,
    input: {
      create: ResolvedScalarCreateInput<TContract, ModelName, State['variantValue'], State['nsId']>;
      update: ScalarUpdateInput<TContract, ModelName, State['nsId'], State['variantValue']>;
      conflictOn?: UniqueKeyFieldList<TContract, ModelName, State['nsId']>;
    },
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<CollectionRowOf<this>>;
  async upsert(
    input: {
      create: ResolvedScalarCreateInput<TContract, ModelName, State['variantValue'], State['nsId']>;
      update: ScalarUpdateInput<TContract, ModelName, State['nsId'], State['variantValue']>;
      conflictOn?: UniqueKeyFieldList<TContract, ModelName, State['nsId']>;
    },
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<unknown> {
    assertModelIsWritten(this.contract, this, 'upsert');
    assertLockCompatible(this.state, 'mutation');
    this.#assertCreatesThroughVariant('upsert');
    assertCreateIgnoresNothing(this.state, this.#addressedModelName(), 'upsert()');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'upsert');

    const conflictColumns = resolveUpsertConflictColumns(
      this.contract,
      this.namespaceId,
      this.modelName,
      input.conflictOn,
    );
    if (conflictColumns.length === 0) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `upsert() for model "${this.#addressedModelName()}" requires conflict columns`,
        { meta: { method: 'upsert', model: this.#addressedModelName() } },
      );
    }

    const graph = upsertGraph(
      this.#descriptionOptions(),
      blindCast<
        Record<string, unknown>,
        'resolved upsert create input is a model-field record for storage mapping'
      >(input.create),
      input.update,
      conflictColumns,
    );
    return runOrmCall(
      this.ctx.runtime,
      this.#writeCall('upsert', annotations, ormResults.row<Row>),
      async (queryable) => {
        const row = await consumeFirstRow(
          queryGraph<Row>(graph, this.#on(queryable), this.#descriptionOptions()),
        );
        if (row) {
          return row;
        }
        throw ormError(
          'ORM.MUTATION_ROW_MISSING',
          `upsert() for model "${this.#addressedModelName()}" did not return a row`,
          { meta: { operation: 'upsert', model: this.#addressedModelName() } },
        );
      },
    );
  }

  /**
   * Write terminal: update a single matching row — the first one the
   * filter matches — and return it (or `null` when no row matched).
   * Requires a prior `.where(...)` — calling `updateFirst(...)` on an
   * unfiltered collection is a type error, and on one whose filter has no
   * condition throws `ORM.WHERE_MISSING`. `where(all())` chooses from every row.
   *
   * The row is the one `first()` returns, so an order, an offset, a cursor, `distinct` and `distinctOn` choose it; after `limit(0)` no row changes and the result is `null`. An update with a relation callback finds its row by the filter alone, so it throws `ORM.ARGUMENT_INVALID` on a collection with an order, a limit, an offset, a cursor, `distinct` or `distinctOn`.
   *
   * Related rows can be created, linked, or unlinked through relation callbacks on any relation:
   * to-one (1:1, N:1), to-many (1:N), and many-to-many (N:M, written through the junction table).
   * The callback receives a mutator exposing `create(...)`, `connect(...)`, and `disconnect(...)`.
   * A to-one `disconnect()` clears the foreign key; a to-many `disconnect()` with no criteria
   * unlinks every related row; an N:M `disconnect()` requires criteria. N:M `create`/`connect` are
   * unavailable when the junction has required columns the relation API cannot populate. Nested
   * updates against existing related rows are not supported through this API.
   *
   * ```typescript
   * // Update one row by id:
   * const updated = await db.orm.User
   *   .where({ id: 1 })
   *   .updateFirst({ name: 'Alice Renamed' });
   *
   * // Update + relink — runs as a graph of internal mutations:
   * await db.orm.User
   *   .where({ id: 1 })
   *   .updateFirst({
   *     name: 'Alice',
   *     posts: (posts) => posts.connect([{ id: 5 }]),
   *   });
   * ```
   *
   * Accepts an optional `configure` callback that receives a
   * `MetaBuilder<'write'>` for attaching typed annotations to the call, including when the input contains relation callbacks.
   */
  async updateFirst<
    Self extends CallWhereFirstOrPassAllToWhereForEveryRow & ModelNotReadFromAView,
    Values,
  >(
    this: Self,
    data:
      | MutationUpdateInput<TContract, ModelName, State['nsId'], State['variantValue']>
      | ((
          model: VariantAwareModelAccessor<
            TContract,
            ModelName,
            State['variantValue'],
            State['nsId']
          >,
          tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
        ) => ExactKeys<
          Values,
          MutationUpdateInput<TContract, ModelName, State['nsId'], State['variantValue']>
        >),
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<CollectionRowOf<Self & HasRow<CollectionRowOf<this>>> | null>;
  async updateFirst(
    data:
      | MutationUpdateInput<TContract, ModelName, State['nsId'], State['variantValue']>
      | UpdateCallback<TContract, ModelName, State['variantValue'], State['nsId']>,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<unknown> {
    assertModelIsWritten(this.contract, this, 'updateFirst');
    assertWriteHasCondition(this.state, this.#addressedModelName(), 'updateFirst');
    assertLockCompatible(this.state, 'mutation');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'updateFirst');
    return runOrmCall(
      this.ctx.runtime,
      this.#writeCall('updateFirst', annotations, ormResults.rowOrNull<Row>),
      (queryable) => this.#updateFirst(queryable, data),
    );
  }

  async #updateFirst(
    queryable: CollectionQueryable,
    data:
      | MutationUpdateInput<TContract, ModelName, State['nsId'], State['variantValue']>
      | UpdateCallback<TContract, ModelName, State['variantValue'], State['nsId']>,
  ): Promise<Row | null> {
    const input = blindCast<
      MutationUpdateInput<Contract<SqlStorage>, string>,
      'update input is a model-field record whose relation fields are callbacks'
    >(this.#updateData(data));
    const { scalarData, relationMutations, variantRelationMutations } = parseMutationInput(
      this.contract,
      this.namespaceId,
      this.modelName,
      input,
      this.#relatedCollection,
      this.state.variantValue,
    );
    if (relationMutations.length > 0 || variantRelationMutations.length > 0) {
      assertRelationUpdateIgnoresNothing(this.state, this.#addressedModelName());
    }
    assertModelFieldNames(
      this.contract,
      this.namespaceId,
      this.modelName,
      scalarData,
      this.state.variantValue,
    );
    const graph = updateFirstGraph(
      this.#descriptionOptions(),
      scalarData,
      relationMutations,
      variantRelationMutations,
    );
    return consumeFirstRow(queryGraph<Row>(graph, this.#on(queryable), this.#descriptionOptions()));
  }

  /**
   * Write terminal: update every matching row and stream the updated
   * rows. Requires a prior `.where(...)` filter with a condition, or `where(all())`; throws `ORM.WHERE_MISSING` otherwise. Throws `ORM.ARGUMENT_INVALID` on a collection with a limit, an offset, a cursor, `distinct` or `distinctOn`, which the statement cannot apply.
   *
   * The returned `AsyncIterableResult<Row>` is BOTH a thenable that
   * resolves to `Row[]` AND an async iterable that streams updated
   * rows as they arrive. Use whichever fits; a result can only be
   * consumed once. Streaming is the default; some driver/plan
   * combinations may still buffer internally before yielding.
   *
   * ```typescript
   * // Thenable — collect updated rows into an array:
   * const updated = await db.orm.Post
   *   .where({ published: false })
   *   .updateAll({ published: true });
   *
   * // Async iterable — stream updated rows as they arrive:
   * for await (const row of db.orm.Post.where({ draft: true }).updateAll({ draft: false })) {
   *   console.log('published', row.id);
   * }
   * ```
   *
   * Accepts an optional `configure` callback that receives a
   * `MetaBuilder<'write'>` for attaching typed annotations.
   */
  updateAll<
    Self extends CallWhereFirstOrPassAllToWhereForEveryRow &
      HasNoUniqueFilter &
      ModelNotReadFromAView,
    Values,
  >(
    this: Self,
    data:
      | ScalarUpdateValues<TContract, ModelName, State['nsId'], State['variantValue']>
      | ((
          model: VariantAwareModelAccessor<
            TContract,
            ModelName,
            State['variantValue'],
            State['nsId']
          >,
          tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
        ) => ExactKeys<
          Values,
          ScalarUpdateValues<TContract, ModelName, State['nsId'], State['variantValue']>
        >),
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): AsyncIterableResult<CollectionRowOf<Self & HasRow<CollectionRowOf<this>>>>;
  updateAll(
    data:
      | ScalarUpdateValues<TContract, ModelName, State['nsId'], State['variantValue']>
      | UpdateCallback<TContract, ModelName, State['variantValue'], State['nsId']>,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): AsyncIterableResult<unknown> {
    assertModelIsWritten(this.contract, this, 'updateAll');
    assertWriteHasCondition(this.state, this.#addressedModelName(), 'updateAll');
    assertBulkWriteIgnoresNothing(this.state, this.#addressedModelName(), 'updateAll');
    assertLockCompatible(this.state, 'mutation');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'updateAll');
    const graph = updateAllGraph(
      this.#descriptionOptions(),
      updateValuesOf(this.#descriptionOptions(), this.#updateData(data)),
      'rows',
    );
    return this.#rowsCall('updateAll', annotations, graph);
  }

  #updateData(
    data:
      | ScalarUpdateValues<TContract, ModelName, State['nsId'], State['variantValue']>
      | UpdateCallback<TContract, ModelName, State['variantValue'], State['nsId']>,
  ): Readonly<Record<string, unknown>> {
    if (typeof data !== 'function') {
      return data;
    }
    const tables = withScopeCopy(this.state.tables);
    return data(
      createModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>(
        this.ctx.context,
        this.namespaceId,
        this.modelName,
        tables,
        this.state.variantValue,
      ),
      this.#callbackTools(tables),
    );
  }

  #rowsCall(method: string, annotations: Annotations | undefined, graph: Graph) {
    return streamOrmCall(
      this.ctx.runtime,
      this.#writeCall(method, annotations, ormResults.rows<Row>),
      (queryable) => queryGraph<Row>(graph, this.#on(queryable), this.#descriptionOptions()),
    );
  }

  #firstRowCall(method: string, annotations: Annotations | undefined, graph: Graph) {
    return runOrmCall(
      this.ctx.runtime,
      this.#writeCall(method, annotations, ormResults.rowOrNull<Row>),
      (queryable) =>
        consumeFirstRow(queryGraph<Row>(graph, this.#on(queryable), this.#descriptionOptions())),
    );
  }

  /**
   * Write terminal: update every matching row without returning them,
   * resolving to the count of rows that were updated. Requires a prior
   * `.where(...)` filter with a condition, or `where(all())`; rejects with `ORM.WHERE_MISSING` otherwise. Throws `ORM.ARGUMENT_INVALID` on a collection with a limit, an offset, a cursor, `distinct` or `distinctOn`, which the statement cannot apply.
   *
   * Prefer `updateAll(...)` when you need the updated rows; prefer
   * this when you only need the affected-row count.
   *
   * ```typescript
   * const count = await db.orm.Post
   *   .where({ published: false })
   *   .updateAndCount({ published: true });
   * ```
   */
  async updateAndCount<
    Self extends CallWhereFirstOrPassAllToWhereForEveryRow &
      HasNoUniqueFilter &
      ModelNotReadFromAView,
    Values,
  >(
    this: Self,
    data:
      | ScalarUpdateValues<TContract, ModelName, State['nsId'], State['variantValue']>
      | ((
          model: VariantAwareModelAccessor<
            TContract,
            ModelName,
            State['variantValue'],
            State['nsId']
          >,
          tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
        ) => ExactKeys<
          Values,
          ScalarUpdateValues<TContract, ModelName, State['nsId'], State['variantValue']>
        >),
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<number>;
  async updateAndCount(
    data:
      | ScalarUpdateValues<TContract, ModelName, State['nsId'], State['variantValue']>
      | UpdateCallback<TContract, ModelName, State['variantValue'], State['nsId']>,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<number> {
    assertModelIsWritten(this.contract, this, 'updateAndCount');
    assertWriteHasCondition(this.state, this.#addressedModelName(), 'updateAndCount');
    assertBulkWriteIgnoresNothing(this.state, this.#addressedModelName(), 'updateAndCount');
    assertLockCompatible(this.state, 'mutation');
    const values = updateValuesOf(this.#descriptionOptions(), this.#updateData(data));
    const graph = updatesNothing(values)
      ? new Graph(this.contract)
      : updateAllGraph(this.#descriptionWithoutIncludes(), values, 'count');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'updateAndCount');
    return this.#countCall(this.#writeCall('updateAndCount', annotations, ormResults.count), graph);
  }

  /**
   * Write terminal: delete a single matching row — the first one the
   * filter matches — and return it (or `null` when no row matched).
   * Requires a prior `.where(...)` — calling `deleteFirst()` on an
   * unfiltered collection is a type error, and on one whose filter has no
   * condition throws `ORM.WHERE_MISSING`. `where(all())` chooses from every row. The row is the one `first()` returns, so an order, an offset, a cursor, `distinct` and `distinctOn` choose it; after `limit(0)` no row is deleted and the result is `null`.
   *
   * ```typescript
   * const deleted = await db.orm.User.where({ id: 1 }).deleteFirst();
   * if (deleted) console.log('deleted', deleted.email);
   * ```
   *
   * Accepts an optional `configure` callback that receives a
   * `MetaBuilder<'write'>` for attaching typed annotations.
   */
  async deleteFirst<Self extends CallWhereFirstOrPassAllToWhereForEveryRow & ModelNotReadFromAView>(
    this: Self,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): Promise<CollectionRowOf<Self & HasRow<CollectionRowOf<this>>> | null>;
  async deleteFirst(configure?: (meta: MetaBuilder<'write'>) => void): Promise<unknown> {
    assertModelIsWritten(this.contract, this, 'deleteFirst');
    assertWriteHasCondition(this.state, this.#addressedModelName(), 'deleteFirst');
    assertLockCompatible(this.state, 'mutation');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'deleteFirst');
    const graph = deleteFirstGraph(this.#descriptionOptions());
    return this.#firstRowCall('deleteFirst', annotations, graph);
  }

  /**
   * Write terminal: delete every matching row and stream the deleted
   * rows. Requires a prior `.where(...)` filter with a condition, or `where(all())`; throws `ORM.WHERE_MISSING` otherwise. Throws `ORM.ARGUMENT_INVALID` on a collection with a limit, an offset, a cursor, `distinct` or `distinctOn`, which the statement cannot apply.
   *
   * The returned `AsyncIterableResult<Row>` is BOTH a thenable that
   * resolves to `Row[]` AND an async iterable that streams deleted
   * rows as they arrive. Use whichever fits; a result can only be
   * consumed once. Streaming is the default; some driver/plan
   * combinations may still buffer internally before yielding.
   *
   * ```typescript
   * // Thenable — collect the deleted rows into an array:
   * const deleted = await db.orm.Post.where({ archived: true }).deleteAll();
   *
   * // Async iterable — stream deleted rows as they arrive:
   * for await (const row of db.orm.Post.where({ archived: true }).deleteAll()) {
   *   console.log('removed', row.id);
   * }
   * ```
   *
   * Accepts an optional `configure` callback that receives a
   * `MetaBuilder<'write'>` for attaching typed annotations.
   */
  deleteAll<
    Self extends CallWhereFirstOrPassAllToWhereForEveryRow &
      HasNoUniqueFilter &
      ModelNotReadFromAView,
  >(
    this: Self,
    configure?: (meta: MetaBuilder<'write'>) => void,
  ): AsyncIterableResult<CollectionRowOf<Self & HasRow<CollectionRowOf<this>>>>;
  deleteAll(configure?: (meta: MetaBuilder<'write'>) => void): AsyncIterableResult<unknown> {
    assertModelIsWritten(this.contract, this, 'deleteAll');
    assertWriteHasCondition(this.state, this.#addressedModelName(), 'deleteAll');
    assertBulkWriteIgnoresNothing(this.state, this.#addressedModelName(), 'deleteAll');
    assertLockCompatible(this.state, 'mutation');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'deleteAll');
    const graph = deleteAllGraph(this.#descriptionOptions(), 'rows');
    return this.#rowsCall('deleteAll', annotations, graph);
  }

  /**
   * Write terminal: delete every matching row without returning them,
   * resolving to the count of rows that were deleted. Requires a prior
   * `.where(...)` filter with a condition, or `where(all())`; rejects with `ORM.WHERE_MISSING` otherwise. Throws `ORM.ARGUMENT_INVALID` on a collection with a limit, an offset, a cursor, `distinct` or `distinctOn`, which the statement cannot apply.
   *
   * Prefer `deleteAll(...)` when you need the deleted rows; prefer
   * this when you only need the affected-row count.
   *
   * ```typescript
   * const removed = await db.orm.Post.where({ archived: true }).deleteAndCount();
   * ```
   */
  async deleteAndCount<
    Self extends CallWhereFirstOrPassAllToWhereForEveryRow &
      HasNoUniqueFilter &
      ModelNotReadFromAView,
  >(this: Self, configure?: (meta: MetaBuilder<'write'>) => void): Promise<number>;
  async deleteAndCount(configure?: (meta: MetaBuilder<'write'>) => void): Promise<number> {
    assertModelIsWritten(this.contract, this, 'deleteAndCount');
    assertWriteHasCondition(this.state, this.#addressedModelName(), 'deleteAndCount');
    assertBulkWriteIgnoresNothing(this.state, this.#addressedModelName(), 'deleteAndCount');
    assertLockCompatible(this.state, 'mutation');
    const annotations = this.#collectAnnotationsFromMeta(configure, 'write', 'deleteAndCount');
    const graph = deleteAllGraph(this.#descriptionWithoutIncludes(), 'count');
    return this.#countCall(this.#writeCall('deleteAndCount', annotations, ormResults.count), graph);
  }

  #descriptionWithoutIncludes() {
    return { ...this.#descriptionOptions(), state: { ...this.state, includes: [] } };
  }

  #assertIncludeRefinementMode(action: string): void {
    if (this.includeRefinementMode) {
      return;
    }

    throw ormError(
      'ORM.INCLUDE_INVALID',
      `${action} is only available inside include() refinement callbacks`,
      { meta: { action } },
    );
  }

  #lock(strength: LockStrength, options: LockWaitRequest | undefined): this {
    if (this.includeRefinementMode) {
      throw lockIncompatible(
        'includeRefinement',
        `${strength}() cannot be called inside an include() refinement callback`,
      );
    }
    assertLockCapability(this.contract, lockStrengthCapabilities[strength], strength);
    assertLockCapability(this.contract, lockOptionCapabilities.of, strength);
    const waitPolicy = lockWaitPolicyOf(strength, options);
    if (waitPolicy !== undefined) {
      assertLockCapability(this.contract, lockOptionCapabilities[waitPolicy], strength);
    }
    const clause = LockingClause.of(strength, {
      of: [this.state.tables.root.alias],
      ...ifDefined('waitPolicy', waitPolicy),
    });
    return this.#cloneSelf({ locking: [...(this.state.locking ?? []), clause] });
  }

  #cloneSelf<Flags = unknown>(overrides: Partial<CollectionState>): this & Flags {
    return blindCast<
      this & Flags,
      'the clone is built by this constructor, so it is an instance of the same class'
    >(this.#createSelf<Row, State>({ ...this.state, ...overrides }));
  }

  #cloneWithRow<NextRow, NextState extends CollectionTypeState = State>(
    overrides: Partial<CollectionState>,
  ): Collection<TContract, ModelName, NextRow, NextState> {
    return this.#createSelf<NextRow, NextState>({
      ...this.state,
      ...overrides,
    });
  }

  #createSelf<NextRow, NextState extends CollectionTypeState>(
    state: CollectionState,
  ): Collection<TContract, ModelName, NextRow, NextState> {
    const Ctor = blindCast<
      CollectionConstructor<TContract>,
      'runtime collection subclasses preserve the Collection constructor contract'
    >(this.constructor);
    return blindCast<
      Collection<TContract, ModelName, NextRow, NextState>,
      'runtime collection cloning erases projected row and state generics'
    >(
      new Ctor(this.ctx, this.modelName, {
        tableName: this.tableName,
        namespaceId: this.namespaceId,
        state,
        registry: this.registry,
        includeRefinementMode: this.includeRefinementMode,
      }),
    );
  }

  #relatedCollection = (
    relation: ResolvedRelation,
  ): RelationCollection<Contract<SqlStorage>, string> =>
    this.#createCollection(relation.to, {
      namespaceId: relation.toNamespace,
      state: narrowedToVariant(
        this.contract,
        relation.toNamespace,
        relation.to,
        emptyState(createCollectionTables(this.contract, relation.toNamespace, relation.to)),
        relation.toVariantValue,
      ),
      includeRefinementMode: false,
    });

  #createCollection<
    ModelNameInner extends string,
    RowInner,
    StateInner extends CollectionTypeState,
  >(
    modelName: ModelNameInner,
    options: CollectionInit<TContract>,
  ): Collection<TContract, ModelNameInner, RowInner, StateInner> {
    const Ctor =
      this.registry.get(modelName) ??
      blindCast<
        CollectionConstructor<TContract>,
        'base Collection constructor is generic over the runtime contract'
      >(CollectionBase);
    return blindCast<
      Collection<TContract, ModelNameInner, RowInner, StateInner>,
      'runtime related collection construction erases model row and state generics'
    >(
      new Ctor(this.ctx, modelName, {
        tableName: options.tableName,
        namespaceId: options.namespaceId,
        state: options.state,
        registry: options.registry ?? this.registry,
        includeRefinementMode: options.includeRefinementMode ?? this.includeRefinementMode,
      }),
    );
  }

  #collectAnnotationsFromMeta<K extends OperationKind>(
    configure: ((meta: MetaBuilder<K>) => void) | undefined,
    kind: K,
    terminalName: string,
  ): Annotations | undefined {
    if (configure === undefined) {
      return undefined;
    }
    const meta = createMetaBuilder(kind, terminalName);
    configure(meta);
    return meta.annotations.size === 0 ? undefined : meta.annotations;
  }
}

const reservedCollectionMembers = [
  'aggregate',
  'all',
  'combine',
  'constructor',
  'create',
  'createAll',
  'createAndCount',
  'cursor',
  'deleteAll',
  'deleteAndCount',
  'deleteFirst',
  'distinct',
  'distinctOn',
  'first',
  'firstOrThrow',
  'forKeyShare',
  'forNoKeyUpdate',
  'forShare',
  'forUpdate',
  'fragment',
  'groupBy',
  'include',
  'limit',
  'offset',
  'orderBy',
  'prepared',
  'select',
  'updateAll',
  'updateAndCount',
  'updateFirst',
  'upsert',
  'using',
  'variant',
  'where',
  'whereUnique',
  'with',
  'ctx',
  'contract',
  'modelName',
  'tableName',
  'namespaceId',
  'state',
  'registry',
  'includeRefinementMode',
  '_row',
] as const;

export type ReservedCollectionMemberName = (typeof reservedCollectionMembers)[number];

/**
 * The members every collection has in Prisma 8.0. A contributed aggregate operation may not take one of these names. The list never grows: a name on it refuses every extension that uses it.
 */
export const reservedCollectionMemberNames: ReadonlySet<string> = new Set(
  reservedCollectionMembers,
);

/**
 * The public collection surface: the chainable builder and terminal methods
 * the class declares, plus one include-scalar reducer per operation the
 * contract's emitted aggregate map declares
 * ({@link AggregateIncludeReducers}). The reducer set derives from the map —
 * chaining preserves it, and a contributed operation surfaces without any
 * client change.
 */
export type Collection<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Row = SimplifyDeep<InferRootRow<TContract, ModelName>>,
  State extends CollectionTypeState = DefaultCollectionTypeState,
> = CollectionBase<TContract, ModelName, Row, State> &
  AggregateIncludeReducers<TContract, ModelName, State['nsId'], State['variantValue']>;

/**
 * The constructor face of {@link Collection}: constructing — or subclassing,
 * as custom collections registered via `orm({ collections })` do — yields the
 * intersection surface, whose reducer members the constructor installs from
 * the registry the execution context carries.
 */
interface CollectionSurfaceConstructor {
  new <
    TContract extends Contract<SqlStorage>,
    ModelName extends string,
    Row = SimplifyDeep<InferRootRow<TContract, ModelName>>,
    State extends CollectionTypeState = DefaultCollectionTypeState,
  >(
    ctx: CollectionContext<TContract>,
    modelName: ModelName,
    options: CollectionInit<TContract>,
  ): Collection<TContract, ModelName, Row, State>;
}

export const Collection = blindCast<
  CollectionSurfaceConstructor,
  'the constructor installs one reducer per aggregate operation the registry contributes'
>(CollectionBase);
