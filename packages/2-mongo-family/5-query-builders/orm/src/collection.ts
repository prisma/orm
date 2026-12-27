import { buildNamespacedEnums, type EnumAccessor } from '@internal/contract/enum-accessor';
import {
  type ContractField,
  type ContractModel,
  type ContractReferenceRelation,
  type ContractValueObject,
  type PlanMeta,
  UNBOUND_NAMESPACE_ID,
  type ValueObjectReference,
  valueObjectAt,
} from '@internal/contract/types';
import {
  AsyncIterableResult,
  type MutationDefaults,
  type MutationDefaultsOp,
  type RuntimeStatementStats,
  runtimeError,
} from '@internal/framework-components/runtime';
import {
  type AnyMongoTypeMaps,
  DOCUMENT_ID,
  defaultMongoDomainNamespaceId,
  type ExtractMongoCodecTypes,
  type MongoContract,
  type MongoContractWithTypeMaps,
  type MongoModelStorage,
  type MongoModelsMap,
  mongoFillsDocumentId,
  mongoModelsOf,
  ownDocumentIdFieldOf,
} from '@internal/mongo-contract';
import { assertShapeCodecs, failureAfterWrite } from '@internal/mongo-query-ast/document-reads';
import type {
  AnyMongoCommand,
  InsertManyResult,
  InsertOneResult,
  MongoAggLiteral,
  MongoExecutionContext,
  MongoFieldShape,
  MongoFilterExpr,
  MongoPreparable,
  MongoQueryExecutor,
  MongoQueryPlan,
  MongoResultShape,
} from '@internal/mongo-query-ast/execution';
import {
  DeleteManyCommand,
  enumMemberCodecFor,
  FindOneAndDeleteCommand,
  FindOneAndUpdateCommand,
  freezeMongoResultShape,
  InsertManyCommand,
  InsertOneCommand,
  isMongoFilterExpr,
  MongoAggFieldRef,
  MongoAndExpr,
  MongoExistsExpr,
  MongoExprFilter,
  MongoFieldFilter,
  UpdateManyCommand,
} from '@internal/mongo-query-ast/execution';
import {
  contractFieldToMongoFieldShape,
  contractModelToMongoResultShape,
  type PagingCount,
} from '@internal/mongo-query-builder';
import type { MongoValue } from '@internal/mongo-value';
import {
  isMongoPreparedParamRef,
  MongoParamRef,
  type MongoPreparedParamRef,
} from '@internal/mongo-value';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { SimplifyDeep } from '@internal/utils/simplify-deep';
import { all, isAll, isTriviallyTrue } from './all';
import type { MongoIncludeExpr } from './collection-state';
import { emptyCollectionState, type MongoCollectionState } from './collection-state';
import { compileMongoQuery } from './compile';
import { decodeFailureBeforeDelete } from './decode-failure-before-delete';
import { fixesDocumentId, matchesNullDocumentId } from './document-id';
import {
  compileFieldOperations,
  createFieldAccessor,
  type FieldAccessor,
  type FieldOperation,
  type UpdateOperator,
} from './field-accessor';
import {
  callerNameOfStoredName,
  documentRowMapper,
  includeAliasOf,
  type ModelStoredNames,
  mapEach,
  modelStoredNamesOf,
  storedDocumentOfRow,
  storedNameOfCallerField,
  storedPathOfCallerPath,
  variantFilterOf,
} from './model-stored-names';
import { ormError } from './orm-errors';
import { ormParam } from './orm-param';
import type { MongoPreparedCollection } from './prepared-collection';
import {
  findPlaceholder,
  rejectExprPlaceholder,
  rejectPlaceholder,
  rejectPlaceholderList,
  rejectPreparedWrite,
  rejectUnknownPathPlaceholder,
  rejectValueObjectPlaceholder,
  type WherePlaceholderField,
  wherePlaceholder,
} from './prepared-placeholders';
import { keptStoredKeys, projectDocument } from './selection';
import type {
  CheckedWhereFilter,
  DiscriminatorValues,
  MongoIncludeSpec,
  MongoWhereFilter,
  NoIncludes,
  ReferenceRelationKeys,
  ResolvedCreateInput,
  SelectedRow,
  UpdateInput,
  VariantSelectable,
} from './types';
import {
  assertWhereObject,
  assertWithResult,
  type UndefinedAt,
  undefinedComparisonValue,
  undefinedFilterValue,
  undefinedInScalarOperand,
  undefinedInside,
  undefinedItem,
} from './undefined-values';
import { fieldNamesIn, upsertPipeline } from './upsert-pipeline';
import { whereEquality } from './where-equality';

type UpdateFieldAccessor<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
  ModelName extends string & keyof MongoModelsMap<TContract>,
  TVariantValue extends string,
> = FieldAccessor<TContract, ModelName, ExtractMongoCodecTypes<TContract>, TVariantValue>;

type ModelFieldKeys<
  TContract extends MongoContract,
  ModelName extends string & keyof MongoModelsMap<TContract>,
> = keyof MongoModelsMap<TContract>[ModelName]['fields'] & string;

export interface MongoCollection<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
  ModelName extends string & keyof MongoModelsMap<TContract>,
  TIncludes extends MongoIncludeSpec<TContract, ModelName> = NoIncludes,
  TVariantValue extends string = never,
  TSelected extends string = never,
> {
  readonly _row?: SimplifyDeep<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /**
   * Narrows to the variant declared with the given discriminator value,
   * injecting a discriminator filter. Call it once, on the base collection:
   * a collection that already has a variant selected refuses it.
   */
  variant<V extends DiscriminatorValues<TContract, ModelName>>(
    this: VariantSelectable<TVariantValue>,
    value: V,
  ): MongoCollection<TContract, ModelName, TIncludes, V, TSelected>;
  /**
   * Appends a filter condition: equality filters from a plain object, or a raw filter expression.
   *
   * An object's values are encoded through codecs. On a list field, one element matches lists containing it, a whole list matches exactly, and `null` matches a null or missing field. A value may not be `undefined`: leave the key out, or put an optional filter in `with()`.
   *
   * An expression names fields as the model does, not their stored names: the ORM translates every field path, including field references inside `$expr`, to the names the documents store. A filter built for the pipeline builder (`db.query`) names stored names, so it is not passed here. Comparison and `$in`/`$nin` values on a scalar field are encoded through the field's codec.
   */
  where<Given>(
    filter: MongoFilterExpr | CheckedWhereFilter<Given, MongoWhereFilter<TContract, ModelName>>,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected>;
  /**
   * Calls `fn` with this collection and returns what it returns. When it returns `undefined`, `null`, `false` or `''`, returns this collection unchanged, so an optional filter is written `.with((q) => status !== undefined && q.where({ status }))`. Any other result must be an object, such as a collection or a promise; a number or `true` throws `ORM.ARGUMENT_INVALID`.
   */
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
  /** Restricts the fields every read and every write returns to the given subset, adding to any earlier `select`. `_id` is returned only when selected. Returns a new immutable collection. */
  select<K extends ModelFieldKeys<TContract, ModelName> = never>(
    ...fields: K[]
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected | K>;
  /** Adds a `$lookup` for a reference relation. Returns a new immutable collection. */
  include<K extends ReferenceRelationKeys<TContract, ModelName> & string>(
    relationName: K,
  ): MongoCollection<TContract, ModelName, TIncludes & Record<K, true>, TVariantValue, TSelected>;
  /** Sets sort order. Returns a new immutable collection. */
  orderBy(
    spec: Partial<Record<ModelFieldKeys<TContract, ModelName>, 1 | -1>>,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected>;
  /** Limits the number of results. Returns a new immutable collection. */
  limit(
    n: PagingCount<TContract>,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected>;
  /** Offsets the results by `n`. Returns a new immutable collection. */
  offset(
    n: PagingCount<TContract>,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected>;
  /** Executes the query and returns all matching rows as an async iterable. */
  all(): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** Executes the query with limit 1. Returns the first matching row or `null`. */
  first(): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null>;
  firstOrThrow(): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** The reads `prepare` can take. A placeholder goes in a scalar field of a `where`, in `limit` and in `offset`. */
  readonly prepared: MongoPreparedCollection<
    SelectedRow<TContract, ModelName, TIncludes, TSelected>
  >;
  /** Inserts the document and returns it as stored, decoded like a read and limited to the selected fields, without reading it back. */
  create(
    data: ResolvedCreateInput<TContract, ModelName, TVariantValue>,
  ): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** Inserts the documents and returns them as stored, in input order, decoded like a read and limited to the selected fields, without reading them back. */
  createAll(
    data: ReadonlyArray<ResolvedCreateInput<TContract, ModelName, TVariantValue>>,
  ): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** Inserts multiple documents and returns the number inserted. */
  createAndCount(
    data: ReadonlyArray<ResolvedCreateInput<TContract, ModelName, TVariantValue>>,
  ): Promise<number>;
  /** Updates one matching document via `findOneAndUpdate`. Returns the updated document, limited to the selected fields, or `null`. Requires a `.where()` with a condition; `.where(all())` does not count, and `ORM.WHERE_MISSING` is thrown otherwise. */
  updateFirst(
    data: UpdateInput<TContract, ModelName, TVariantValue>,
  ): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null>;
  /** Updates one matching document using field operations from a callback. Returns it as `updateFirst(data)` does. Requires a `.where()` with a condition; `.where(all())` does not count, and `ORM.WHERE_MISSING` is thrown otherwise. */
  updateFirst(
    callback: (u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[],
  ): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null>;
  /** Non-atomic: captures matching `_id`s, updates, then re-reads by `_id`. Requires a `.where()` with a condition, or `.where(all())` for every document; throws `ORM.WHERE_MISSING` otherwise. */
  updateAll(
    data: UpdateInput<TContract, ModelName, TVariantValue>,
  ): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** Updates all matching documents using field operations from a callback. Requires a `.where()` with a condition, or `.where(all())` for every document; throws `ORM.WHERE_MISSING` otherwise. */
  updateAll(
    callback: (u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[],
  ): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** Updates all matching documents and returns the number modified. Requires a `.where()` with a condition, or `.where(all())` for every document; throws `ORM.WHERE_MISSING` otherwise. */
  updateAndCount(data: UpdateInput<TContract, ModelName, TVariantValue>): Promise<number>;
  /** Updates all matching documents using field operations and returns the number modified. Requires a `.where()` with a condition, or `.where(all())` for every document; throws `ORM.WHERE_MISSING` otherwise. */
  updateAndCount(
    callback: (u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[],
  ): Promise<number>;
  /** Deletes one matching document via `findOneAndDelete`. Returns the deleted document, limited to the selected fields, or `null`. Requires a `.where()` with a condition; `.where(all())` does not count, and `ORM.WHERE_MISSING` is thrown otherwise. */
  deleteFirst(): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null>;
  /** Non-atomic: reads matching docs then deletes them. Concurrent writes may cause stale results. Requires a `.where()` with a condition, or `.where(all())` for every document; throws `ORM.WHERE_MISSING` otherwise. */
  deleteAll(): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** Deletes all matching documents and returns the number deleted. Requires a `.where()` with a condition, or `.where(all())` for every document; throws `ORM.WHERE_MISSING` otherwise. */
  deleteAndCount(): Promise<number>;
  /**
   * On insert: `update` fields are applied via `$set`, remaining `create` fields via `$setOnInsert`.
   * This means `update` values take precedence over `create` for overlapping fields on insert.
   * A field that `create` sets and that has an update default (such as `temporal.UpdatedAt`) keeps the `create` value on insert and advances on update; that case is sent as one upsert with an update pipeline that tells an insert from an update.
   * When the filter is an equality on the document id, an inserted document gets that id, and no generated one. An id that MongoDB does not fill and the contract does not generate must still be in `create`.
   * Returns the inserted or updated document, limited to the selected fields.
   * Requires a `.where()` with a condition; `.where(all())` does not count, and `ORM.WHERE_MISSING` is thrown otherwise.
   */
  upsert(input: {
    create: ResolvedCreateInput<TContract, ModelName, TVariantValue>;
    update: UpdateInput<TContract, ModelName, TVariantValue>;
  }): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
  /** Upsert using field operations callback for the update part. Requires a `.where()` with a condition; `.where(all())` does not count, and `ORM.WHERE_MISSING` is thrown otherwise. */
  upsert(input: {
    create: ResolvedCreateInput<TContract, ModelName, TVariantValue>;
    update: (u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[];
  }): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>>;
}

type UpdateMethod = 'updateFirst' | 'updateAll' | 'updateAndCount';

type FilteredWriteMethod = UpdateMethod | 'deleteFirst' | 'deleteAll' | 'deleteAndCount' | 'upsert';

function repeatedFieldOpsFix(
  method: UpdateMethod | 'upsert',
  field: string,
  operators: readonly UpdateOperator[],
): string {
  const guide =
    '"One operation per field" in the MongoDB queries guide of the prisma-8 skill has an example and the';
  const combine = `Return one operation on ${field} with the combined result, such as inc(3) for inc(1) and inc(2)`;
  const addsItems = (['$push', '$addToSet'] as const).some((adder) =>
    operators.every((operator) => operator === adder),
  );
  if (method === 'upsert') {
    const updateThenCreate = `Update the document first, with findOneAndUpdate of the query builder (db.query). Only if it returned none, call create() with the values of create and of where. Without a unique index on the fields of where, two callers at once can each create a document. ${guide} differences from the ORM.`;
    return addsItems
      ? updateThenCreate
      : `${combine}. If the operations cannot be combined, replace the upsert. ${updateThenCreate}`;
  }
  return addsItems
    ? `To add several items in one atomic command, use the query builder (db.query), whose push and addToSet take { $each: [...] }. It sends names and values as they are stored, so an ObjectId field needs an ObjectId, not its text. ${guide} other differences. Otherwise send a second update, which is a separate write.`
    : `${combine}, or set with the whole list. Otherwise send a second update, which is a separate write.`;
}

/** A value the encoder reads as a value object, key by key: any object but a list or a parameter, class instances included. */
function isValueObjectInput(value: unknown): value is Readonly<Record<string, unknown>> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof MongoParamRef) &&
    !isMongoPreparedParamRef(value)
  );
}

const COMPARISON_OPERATORS: ReadonlySet<string> = new Set([
  '$eq',
  '$ne',
  '$gt',
  '$gte',
  '$lt',
  '$lte',
]);
const MEMBERSHIP_OPERATORS: ReadonlySet<string> = new Set(['$in', '$nin']);

type ValuePurpose = 'write' | 'filter';

function modelOf(contract: MongoContract, modelName: string): ContractModel<MongoModelStorage> {
  const model = mongoModelsOf(contract.domain, defaultMongoDomainNamespaceId)[modelName];
  if (model === undefined) {
    throw ormError('ORM.MODEL_UNKNOWN', `Unknown model: "${modelName}".`, {
      meta: { model: modelName },
    });
  }
  return model;
}

function resolveCollectionName(model: ContractModel<MongoModelStorage>, modelName: string): string {
  return model.storage.collection ?? modelName;
}

function topLevelUpdateFields(
  updateDoc: Record<string, Record<string, MongoValue>>,
): ReadonlySet<string> {
  const fields = new Set<string>();
  for (const operatorGroup of Object.values(updateDoc)) {
    for (const fieldPath of Object.keys(operatorGroup)) {
      fields.add(fieldPath.split('.')[0] ?? fieldPath);
    }
  }
  return fields;
}

/** The contract's enum accessors by namespace and enum name, which a written enum value is checked against. */
export type MongoEnumAccessors = Readonly<
  Record<string, Readonly<Record<string, EnumAccessor>> | undefined>
>;

/** The context contract's enum accessors, each reading its members through its codec in the context. */
export function buildEnumAccessors(context: MongoExecutionContext): MongoEnumAccessors {
  return buildNamespacedEnums(context.contract.domain, enumMemberCodecFor(context.codecs));
}

/** What a collection runs against: the execution context, whose contract, codecs and mutation defaults it uses, and the runtime that executes its plans. Mirrors the SQL ORM's `CollectionContext`. */
export interface MongoCollectionContext<TContract extends MongoContract> {
  readonly context: MongoExecutionContext<TContract>;
  readonly runtime: MongoQueryExecutor;
}

function describeValue(value: unknown): string {
  if (typeof value === 'bigint') return `${value}n`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const LIST_INDEX = /^\d+$/;

/** Stores `value` as an own key of `target`, so a key named `__proto__` is a key rather than the prototype. */
function defineOwn<Value>(target: Record<string, Value>, key: string, value: Value): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function rejectLiteralPlaceholder(literal: MongoAggLiteral): MongoAggLiteral {
  rejectExprPlaceholder(literal.value);
  return literal;
}

function placeholderInFilter(filter: MongoFilterExpr): MongoPreparedParamRef | undefined {
  let found: MongoPreparedParamRef | undefined;
  filter.rewrite({
    field: (fieldFilter) => {
      found ??= findPlaceholder(fieldFilter.value);
      return fieldFilter;
    },
    expr: (exprFilter) => {
      exprFilter.aggExpr.rewrite({
        literal: (literal) => {
          found ??= findPlaceholder(literal.value);
          return literal;
        },
      });
      return exprFilter;
    },
  });
  return found;
}

export class MongoCollectionImpl<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
  ModelName extends string & keyof MongoModelsMap<TContract>,
  TIncludes extends MongoIncludeSpec<TContract, ModelName> = NoIncludes,
  TVariantValue extends string = never,
  TSelected extends string = never,
> implements MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected>
{
  readonly #contract: TContract;
  readonly #modelName: ModelName;
  readonly #ctx: MongoCollectionContext<TContract>;
  readonly #enums: MongoEnumAccessors;
  readonly #executor: MongoQueryExecutor;
  readonly #mutationDefaults: MutationDefaults;
  #collectionName: string;
  #state: MongoCollectionState;
  #variantValue: string | undefined;

  constructor(
    ctx: MongoCollectionContext<TContract>,
    modelName: ModelName,
    enums: MongoEnumAccessors,
  ) {
    this.#ctx = ctx;
    this.#enums = enums;
    this.#contract = ctx.context.contract;
    this.#modelName = modelName;
    this.#executor = ctx.runtime;
    this.#mutationDefaults = ctx.context;
    this.#collectionName = resolveCollectionName(modelOf(this.#contract, modelName), modelName);
    this.#state = emptyCollectionState();
  }

  variant<V extends DiscriminatorValues<TContract, ModelName>>(
    value: V,
  ): MongoCollection<TContract, ModelName, TIncludes, V, TSelected> {
    const model = mongoModelsOf(this.#contract.domain, defaultMongoDomainNamespaceId)[
      this.#modelName
    ];
    const discriminator = model?.discriminator;
    const selectedValue = this.#variantValue;

    if (selectedValue !== undefined) {
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `variant("${value}") cannot be called on model "${this.#modelName}" because variant("${selectedValue}") is already selected; call variant() on the base collection instead`,
        {
          meta: {
            method: 'variant',
            model: this.#modelName,
            variant: selectedValue,
            variantModel: model?.variants?.[selectedValue]?.model,
            selectedValue,
            reason: 'variant-already-selected',
          },
        },
      );
    }

    if (!discriminator || model?.variants?.[value] === undefined) {
      const declaredValues = discriminator ? Object.keys(model?.variants ?? {}) : [];
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        declaredValues.length === 0
          ? `variant("${value}") cannot narrow model "${this.#modelName}": it declares no discriminator values`
          : `variant("${value}") cannot narrow model "${this.#modelName}": the declared discriminator values are ${declaredValues.map((declared) => `"${declared}"`).join(', ')}`,
        {
          meta: {
            method: 'variant',
            argument: 'value',
            model: this.#modelName,
            value,
            declaredValues,
          },
        },
      );
    }

    const filter = MongoFieldFilter.eq(
      storedNameOfCallerField(
        modelStoredNamesOf(this.#contract, this.#modelName),
        discriminator.field,
      ),
      ormParam(value, discriminator.field),
    );
    return this.#cloneAs<V, TSelected>(
      { filters: [...this.#state.filters, filter], variantFilter: filter },
      value,
    );
  }

  with(fn: (collection: unknown) => unknown): unknown {
    const result = fn(this);
    if (result === undefined || result === null || result === false || result === '') {
      return this;
    }
    assertWithResult(result, this.#modelName);
    return result;
  }

  where(
    filter: unknown,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected> {
    if (isMongoFilterExpr(filter)) {
      if (isAll(filter)) return this.#clone({ whereAll: true });
      if (isTriviallyTrue(filter))
        return this.#clone({ filters: [...this.#state.filters, filter] });
      this.#assertNoUndefinedOperand(filter);
      const encoded = filter.rewrite({
        field: (fieldFilter) => this.#encodeFieldFilter(fieldFilter),
        exists: (existsFilter) =>
          isAll(existsFilter)
            ? existsFilter
            : new MongoExistsExpr(this.#storedPath(existsFilter.field), existsFilter.exists),
        expr: (exprFilter) =>
          MongoExprFilter.of(
            exprFilter.aggExpr.rewrite({
              fieldRef: (ref) =>
                ref.path.startsWith('$') ? ref : MongoAggFieldRef.of(this.#storedPath(ref.path)),
              literal: rejectLiteralPlaceholder,
            }),
          ),
      });
      return this.#clone({ filters: [...this.#state.filters, encoded] });
    }
    assertWhereObject(filter, this.#modelName);
    const compiled = this.#compileWhereObject(filter);
    return this.#clone({ filters: [...this.#state.filters, ...compiled] });
  }

  select<K extends ModelFieldKeys<TContract, ModelName> = never>(
    ...fields: K[]
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected | K> {
    const storage = this.#storedNames();
    return this.#cloneAs<TVariantValue, TSelected | K>(
      {
        selectedFields: [
          ...(this.#state.selectedFields ?? []),
          ...fields.map((field) => storedNameOfCallerField(storage, field)),
        ],
      },
      this.#variantValue,
    );
  }

  include<K extends ReferenceRelationKeys<TContract, ModelName> & string>(
    relationName: K,
  ): MongoCollection<TContract, ModelName, TIncludes & Record<K, true>, TVariantValue, TSelected> {
    const model = modelOf(this.#contract, this.#modelName);
    const relation = model.relations?.[relationName];
    if (!relation) {
      throw ormError(
        'ORM.RELATION_UNKNOWN',
        `Unknown relation "${relationName}" on model "${this.#modelName}"`,
        { meta: { model: this.#modelName, relation: relationName } },
      );
    }

    if (!('on' in relation)) {
      throw ormError(
        'ORM.INCLUDE_UNSUPPORTED',
        `Relation "${relationName}" is an embed relation — only reference relations can be included`,
        { meta: { model: this.#modelName, relation: relationName } },
      );
    }

    const ref: ContractReferenceRelation = relation;
    const localField = ref.on.localFields[0];
    const foreignField = ref.on.targetFields[0];
    if (
      !localField ||
      !foreignField ||
      ref.on.localFields.length !== 1 ||
      ref.on.targetFields.length !== 1
    ) {
      throw ormError(
        'ORM.INCLUDE_UNSUPPORTED',
        `Compound references are not yet supported: relation "${relationName}"`,
        { meta: { model: this.#modelName, relation: relationName } },
      );
    }

    const targetModelName = ref.to.model;
    const targetModel = mongoModelsOf(this.#contract.domain, defaultMongoDomainNamespaceId)[
      targetModelName
    ];
    if (!targetModel) {
      throw new InvariantError(
        `Target model "${targetModelName}" not found for relation "${relationName}"`,
      );
    }

    const includeExpr: MongoIncludeExpr = {
      relationName,
      alias: includeAliasOf(this.#contract, this.#modelName, relationName, this.#state.includes),
      targetModelName,
      targetModel,
      variantFilter: variantFilterOf(this.#contract, targetModelName),
      from: resolveCollectionName(targetModel, targetModelName),
      localField: storedNameOfCallerField(this.#storedNames(), localField),
      foreignField: storedNameOfCallerField(
        modelStoredNamesOf(this.#contract, targetModelName),
        foreignField,
      ),
      cardinality: ref.cardinality,
    };

    return blindCast<
      MongoCollection<TContract, ModelName, TIncludes & Record<K, true>, TVariantValue, TSelected>,
      'include clone state contains the appended relation but the generic include refinement is not inferred'
    >(
      this.#clone({
        includes: [...this.#state.includes, includeExpr],
      }),
    );
  }

  orderBy(
    spec: Partial<Record<ModelFieldKeys<TContract, ModelName>, 1 | -1>>,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected> {
    const storage = this.#storedNames();
    const merged: Readonly<Record<string, 1 | -1>> = {
      ...this.#state.orderBy,
      ...Object.fromEntries(
        Object.entries(spec).flatMap(([field, direction]) =>
          direction === undefined ? [] : [[storedNameOfCallerField(storage, field), direction]],
        ),
      ),
    };
    return this.#clone({ orderBy: merged });
  }

  limit(
    n: PagingCount<TContract>,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected> {
    return this.#clone({ limit: n });
  }

  offset(
    n: PagingCount<TContract>,
  ): MongoCollection<TContract, ModelName, TIncludes, TVariantValue, TSelected> {
    return this.#clone({ offset: n });
  }

  all(): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    return this.#query();
  }

  async first(): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null> {
    return this.#run(this.#describeFirst());
  }

  get prepared(): MongoPreparedCollection<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    return {
      all: () => this.#describeRows(),
      first: () => this.#describeFirst(),
      firstOrThrow: () => this.#describeFirstOrThrow(),
    };
  }

  async firstOrThrow(): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    return this.#run(this.#describeFirstOrThrow());
  }

  async create(
    data: ResolvedCreateInput<TContract, ModelName, TVariantValue>,
  ): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    this.#rejectIncludes('create');
    const normalized = this.#withCreateDefaults(
      this.#injectDiscriminator(
        this.#stripUndefined(
          blindCast<
            Record<string, unknown>,
            'resolved Mongo create input is a model-field value record'
          >(data),
        ),
      ),
      new Map(),
    );
    const document = this.#requireDocumentId('create', this.#toDocument(normalized));
    const command = new InsertOneCommand(this.#collectionName, document);
    const results = await this.#drainPlan(command, this.#insertOneResultShape());
    return blindCast<
      SelectedRow<TContract, ModelName, TIncludes, TSelected>,
      'the insert result carries the written document, decoded through the model result shape like a read'
    >(
      this.#rowOf(
        blindCast<InsertOneResult, 'InsertOneCommand yields one InsertOneResult'>(results[0])
          .document,
      ),
    );
  }

  createAll(
    data: ReadonlyArray<ResolvedCreateInput<TContract, ModelName, TVariantValue>>,
  ): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    this.#rejectIncludes('createAll');
    const self = this;
    async function* gen(): AsyncGenerator<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
      const defaultValueCache = new Map<string, unknown>();
      const normalizedRows = data.map((d) =>
        self.#withCreateDefaults(
          self.#injectDiscriminator(
            self.#stripUndefined(
              blindCast<
                Record<string, unknown>,
                'resolved Mongo create-all input is a model-field value record'
              >(d),
            ),
          ),
          defaultValueCache,
        ),
      );
      const command = new InsertManyCommand(
        self.#collectionName,
        normalizedRows.map((d) => self.#requireDocumentId('createAll', self.#toDocument(d))),
      );
      const results = await self.#drainPlan(command, self.#insertManyResultShape());
      const { documents } = blindCast<
        InsertManyResult,
        'InsertManyCommand yields one InsertManyResult'
      >(results[0]);
      for (const document of documents) {
        yield blindCast<
          SelectedRow<TContract, ModelName, TIncludes, TSelected>,
          'the insert result carries the written documents, decoded through the model result shape like a read'
        >(self.#rowOf(document));
      }
    }
    return new AsyncIterableResult(gen());
  }

  async createAndCount(
    data: ReadonlyArray<ResolvedCreateInput<TContract, ModelName, TVariantValue>>,
  ): Promise<number> {
    this.#rejectIncludes('createAndCount');
    const defaultValueCache = new Map<string, unknown>();
    const documents = data.map((d) =>
      this.#requireDocumentId(
        'createAndCount',
        this.#toDocument(
          this.#withCreateDefaults(
            this.#injectDiscriminator(
              this.#stripUndefined(
                blindCast<
                  Record<string, unknown>,
                  'resolved Mongo create-and-count input is a model-field value record'
                >(d),
              ),
            ),
            defaultValueCache,
          ),
        ),
      ),
    );
    const command = new InsertManyCommand(this.#collectionName, documents);
    const results = await this.#drainPlan(command);
    return blindCast<
      { insertedCount: number },
      'InsertManyCommand runtime result exposes insertedCount'
    >(results[0]).insertedCount;
  }

  async updateFirst(
    dataOrCallback:
      | UpdateInput<TContract, ModelName, TVariantValue>
      | ((u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[]),
  ): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null> {
    this.#requireFilters('updateFirst');
    this.#rejectFilterPlaceholders('updateFirst');
    this.#rejectWindowing('updateFirst');
    this.#rejectIncludes('updateFirst');
    const filter = this.#mergeFilters();
    const updateDoc = this.#withUpdateDefaults(
      this.#resolveUpdateDoc('updateFirst', dataOrCallback),
      new Map(),
    );
    const command = new FindOneAndUpdateCommand(this.#collectionName, filter, updateDoc, false);
    const results = await this.#drainPlan(command, this.#modelResultShape());
    const result = results[0];
    return result === undefined
      ? null
      : blindCast<
          SelectedRow<TContract, ModelName, TIncludes, TSelected>,
          'FindOneAndUpdateCommand plan carries the model resultShape; the runtime decodes the returned document like a read'
        >(this.#rowOf(result));
  }

  updateAll(
    dataOrCallback:
      | UpdateInput<TContract, ModelName, TVariantValue>
      | ((u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[]),
  ): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    this.#requireFilters('updateAll');
    this.#rejectFilterPlaceholders('updateAll');
    this.#rejectWindowing('updateAll');
    const self = this;
    async function* gen(): AsyncGenerator<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
      const updateDoc = self.#withUpdateDefaults(
        self.#resolveUpdateDoc('updateAll', dataOrCallback),
        new Map(),
      );
      const { resultShape } = self.#compile();
      if (resultShape !== undefined) {
        assertShapeCodecs(resultShape, self.#ctx.context.codecs, self.#collectionName);
      }
      const ids = await self.#readMatchingIds();
      if (ids.length === 0) return;

      const filter = self.#mergeFilters();
      const command = new UpdateManyCommand(self.#collectionName, filter, updateDoc);
      await self.#drainPlan(command);

      const idFilter = MongoFieldFilter.in(
        '_id',
        ids.map((id) => ormParam(id, '_id')),
      );
      async function* changed() {
        try {
          yield* self.#clone({ filters: [idFilter] }).#query();
        } catch (error) {
          throw failureAfterWrite(error);
        }
      }
      // Not `yield*`, which would hand an error the caller throws into this generator to the catch above.
      for await (const row of changed()) yield row;
    }
    return new AsyncIterableResult(gen());
  }

  async updateAndCount(
    dataOrCallback:
      | UpdateInput<TContract, ModelName, TVariantValue>
      | ((u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[]),
  ): Promise<number> {
    this.#requireFilters('updateAndCount');
    this.#rejectFilterPlaceholders('updateAndCount');
    this.#rejectWindowing('updateAndCount');
    this.#rejectIncludes('updateAndCount');
    const filter = this.#mergeFilters();
    const updateDoc = this.#withUpdateDefaults(
      this.#resolveUpdateDoc('updateAndCount', dataOrCallback),
      new Map(),
    );
    const command = new UpdateManyCommand(this.#collectionName, filter, updateDoc);
    const stats = await this.#executePlan(command);
    return stats.affectedRows;
  }

  async deleteFirst(): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null> {
    this.#requireFilters('deleteFirst');
    this.#rejectFilterPlaceholders('deleteFirst');
    this.#rejectWindowing('deleteFirst');
    this.#rejectIncludes('deleteFirst');
    const filter = this.#mergeFilters();
    const command = new FindOneAndDeleteCommand(this.#collectionName, filter);
    const results = await this.#drainPlan(command, this.#modelResultShape());
    const result = results[0];
    return result === undefined
      ? null
      : blindCast<
          SelectedRow<TContract, ModelName, TIncludes, TSelected>,
          'FindOneAndDeleteCommand plan carries the model resultShape; the runtime decodes the returned document like a read'
        >(this.#rowOf(result));
  }

  deleteAll(): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    this.#requireFilters('deleteAll');
    this.#rejectFilterPlaceholders('deleteAll');
    this.#rejectWindowing('deleteAll');
    const self = this;
    async function* gen(): AsyncGenerator<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
      const docs: SelectedRow<TContract, ModelName, TIncludes, TSelected>[] = [];
      try {
        for await (const row of self.#query()) {
          docs.push(row);
        }
      } catch (error) {
        throw decodeFailureBeforeDelete(error);
      }
      const filter = self.#mergeFilters();
      const command = new DeleteManyCommand(self.#collectionName, filter);
      await self.#drainPlan(command);
      yield* docs;
    }
    return new AsyncIterableResult(gen());
  }

  async deleteAndCount(): Promise<number> {
    this.#requireFilters('deleteAndCount');
    this.#rejectFilterPlaceholders('deleteAndCount');
    this.#rejectWindowing('deleteAndCount');
    this.#rejectIncludes('deleteAndCount');
    const filter = this.#mergeFilters();
    const command = new DeleteManyCommand(this.#collectionName, filter);
    const stats = await this.#executePlan(command);
    return stats.affectedRows;
  }

  async upsert(input: {
    create: ResolvedCreateInput<TContract, ModelName, TVariantValue>;
    update:
      | UpdateInput<TContract, ModelName, TVariantValue>
      | ((u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[]);
  }): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    this.#requireFilters('upsert');
    this.#rejectFilterPlaceholders('upsert');
    this.#rejectWindowing('upsert');
    this.#rejectIncludes('upsert');
    const filter = this.#mergeFilters();
    if (matchesNullDocumentId(filter)) this.#refuseNullDocumentId();
    const defaultValueCache = new Map<string, unknown>();

    const explicitCreate = this.#injectDiscriminator(
      this.#stripUndefined(
        blindCast<
          Record<string, unknown>,
          'resolved Mongo upsert create input is a model-field value record'
        >(input.create),
      ),
    );
    const explicitCreateFields = new Set(Object.keys(this.#storedKeys(explicitCreate)));
    const created = this.#requireDocumentId(
      'upsert',
      this.#toDocument(this.#withCreateDefaults(explicitCreate, defaultValueCache)),
    );
    const { [DOCUMENT_ID]: _generatedId, ...createdWithoutId } = created;
    const allCreateFields =
      fixesDocumentId(filter) && !explicitCreateFields.has(DOCUMENT_ID)
        ? createdWithoutId
        : created;

    let updateDoc: Record<string, Record<string, MongoValue>>;
    if (typeof input.update === 'function') {
      const accessor = createFieldAccessor<
        TContract,
        ModelName,
        ExtractMongoCodecTypes<TContract>,
        TVariantValue
      >();
      const ops = input.update(accessor);
      this.#rejectDocumentIdOps(ops);
      this.#rejectRepeatedFieldOps('upsert', ops);
      const dotPathOp = ops.find((op) => op.field.includes('.'));
      if (dotPathOp) {
        throw ormError(
          'ORM.OPERATION_UNSUPPORTED',
          `upsert() does not support dot-path field operations (found "${dotPathOp.field}"). ` +
            'Dot-path updates conflict with $setOnInsert on the insert path, producing incomplete documents. ' +
            'Use top-level field operations instead.',
          { meta: { method: 'upsert', field: dotPathOp.field } },
        );
      }
      updateDoc = compileFieldOperations(
        ops,
        (field, value, operator) => this.#wrapFieldOpValue(field, value, operator),
        (field) => this.#storedPath(field),
      );
    } else {
      const setFields = this.#toSetFields(
        blindCast<
          Record<string, unknown>,
          'resolved Mongo upsert update input is a partial model-field value record'
        >(input.update),
      );
      updateDoc = {};
      if (Object.keys(setFields).length > 0) {
        updateDoc['$set'] = setFields;
      }
    }

    const explicitUpdateFields = topLevelUpdateFields(updateDoc);
    const withUpdateDefaults = this.#withUpdateDefaults(updateDoc, defaultValueCache);
    const generatedSetByCreate = Object.keys(withUpdateDefaults['$set'] ?? {}).filter(
      (field) => !explicitUpdateFields.has(field) && explicitCreateFields.has(field),
    );
    if (generatedSetByCreate.length === 0) {
      return this.#upsertCommand(filter, withUpdateDefaults, allCreateFields);
    }
    if (created !== allCreateFields && Object.hasOwn(created, DOCUMENT_ID)) {
      this.#refuseAmbiguousInsert(filter, generatedSetByCreate);
    }

    const results = await this.#drainPlan(
      new FindOneAndUpdateCommand(
        this.#collectionName,
        filter,
        upsertPipeline({
          filter,
          update: withUpdateDefaults,
          create: allCreateFields,
          createWins: new Set(generatedSetByCreate),
        }),
        true,
      ),
      this.#modelResultShape(),
    );
    return blindCast<
      SelectedRow<TContract, ModelName, TIncludes, TSelected>,
      'FindOneAndUpdateCommand upsert plan carries the model resultShape; the runtime decodes the returned document like a read'
    >(this.#rowOf(results[0]));
  }

  async #upsertCommand(
    filter: MongoFilterExpr,
    updateDoc: Record<string, Record<string, MongoValue>>,
    allCreateFields: Record<string, MongoValue>,
  ): Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    const updatedFields = topLevelUpdateFields(updateDoc);
    const insertOnlyFields: Record<string, MongoValue> = {};
    for (const [key, value] of Object.entries(allCreateFields)) {
      if (!updatedFields.has(key)) {
        insertOnlyFields[key] = value;
      }
    }
    const command = new FindOneAndUpdateCommand(
      this.#collectionName,
      filter,
      Object.keys(insertOnlyFields).length > 0 || updatedFields.size === 0
        ? { ...updateDoc, $setOnInsert: insertOnlyFields }
        : updateDoc,
      true,
    );
    const results = await this.#drainPlan(command, this.#modelResultShape());
    return blindCast<
      SelectedRow<TContract, ModelName, TIncludes, TSelected>,
      'FindOneAndUpdateCommand upsert plan carries the model resultShape; the runtime decodes the returned document like a read'
    >(this.#rowOf(results[0]));
  }

  async #readMatchingIds(): Promise<unknown[]> {
    const idQuery = this.#clone({
      includes: [],
      selectedFields: ['_id'],
      orderBy: undefined,
      limit: undefined,
      offset: undefined,
    });
    const ids: unknown[] = [];
    // Strip resultShape so the runtime yields wire-level _id values (e.g. ObjectId)
    // rather than decoded hex strings. The follow-up $in filter in updateAll wraps
    // these in bare MongoParamRefs with no codecId; round-tripping a decoded string
    // back through the adapter would require attaching the field's codecId, which
    // we don't do here. Do not "tidy" the destructure away — the prefetch+modify+
    // re-read flow depends on it.
    const { resultShape: _rs, ...planWithoutShape } = idQuery.#compile();
    for await (const row of this.#executor.query(planWithoutShape)) {
      ids.push(row['_id']);
    }
    return ids;
  }

  #query(): AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>> {
    return this.#run(this.#describeRows());
  }

  #run<Result>(read: MongoPreparable<Record<string, unknown>, Result>): Result {
    return read.consume(this.#executor.query(read.plan));
  }

  #describeRows(): MongoPreparable<
    Record<string, unknown>,
    AsyncIterableResult<SelectedRow<TContract, ModelName, TIncludes, TSelected>>
  > {
    const plan = this.#compile();
    const rowOf = this.#rowMapper();
    const kept = keptStoredKeys(this.#state);
    return {
      plan,
      consume: (documents) => {
        async function* rows(): AsyncGenerator<
          SelectedRow<TContract, ModelName, TIncludes, TSelected>
        > {
          for await (const document of documents) {
            yield blindCast<
              SelectedRow<TContract, ModelName, TIncludes, TSelected>,
              'a document of the model read as its fields is a row of the model'
            >(rowOf(projectDocument(document, kept)));
          }
        }
        return new AsyncIterableResult(rows());
      },
    };
  }

  #describeFirst(): MongoPreparable<
    Record<string, unknown>,
    Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected> | null>
  > {
    const rows = this.#clone({ limit: 1 }).#describeRows();
    return {
      plan: rows.plan,
      consume: async (documents) => {
        for await (const row of rows.consume(documents)) {
          return row;
        }
        return null;
      },
    };
  }

  #describeFirstOrThrow(): MongoPreparable<
    Record<string, unknown>,
    Promise<SelectedRow<TContract, ModelName, TIncludes, TSelected>>
  > {
    const rows = this.#clone({ limit: 1 }).#describeRows();
    return {
      plan: rows.plan,
      consume: (documents) => rows.consume(documents).firstOrThrow(),
    };
  }

  #rowMapper(): (document: unknown) => unknown {
    return documentRowMapper(
      this.#contract,
      this.#modelName,
      this.#variantModelName(),
      this.#state.includes,
    );
  }

  /** A document a write returns, as a row: only what a read's projection keeps. */
  #rowOf(document: unknown): unknown {
    return this.#rowMapper()(projectDocument(document, keptStoredKeys(this.#state)));
  }

  #variantModelName(): string | undefined {
    if (this.#variantValue === undefined) return undefined;
    const model = mongoModelsOf(this.#contract.domain, defaultMongoDomainNamespaceId)[
      this.#modelName
    ];
    return model?.variants?.[this.#variantValue]?.model;
  }

  #storedNames(): ModelStoredNames {
    return modelStoredNamesOf(this.#contract, this.#modelName, this.#variantModelName());
  }

  #storedPath(path: string): string {
    return storedPathOfCallerPath(this.#storedNames(), path);
  }

  #storedKeys(data: Record<string, unknown>): Record<string, unknown> {
    const storage = this.#storedNames();
    return Object.fromEntries(
      Object.entries(data).map(([key, value]) => [storedPathOfCallerPath(storage, key), value]),
    );
  }

  #rejectDocumentIdOps(ops: readonly FieldOperation[]): void {
    const idOp = ops.find((op) => this.#storedPath(op.field).split('.')[0] === '_id');
    if (idOp) {
      throw ormError('ORM.FIELD_IMMUTABLE', `Mutation payloads cannot modify \`${idOp.field}\``, {
        meta: { field: idOp.field },
      });
    }
  }

  /** An update document holds one value per operator and field, so a second operation with the same operator would replace the first, and the server refuses two operators on one field. */
  #rejectRepeatedFieldOps(method: UpdateMethod | 'upsert', ops: readonly FieldOperation[]): void {
    const opsByStoredPath = new Map<string, FieldOperation[]>();
    for (const op of ops) {
      const storedPath = this.#storedPath(op.field);
      const sameField = opsByStoredPath.get(storedPath);
      if (sameField === undefined) opsByStoredPath.set(storedPath, [op]);
      else sameField.push(op);
    }
    for (const [first, ...others] of opsByStoredPath.values()) {
      if (first === undefined || others.length === 0) continue;
      const model = this.#modelName;
      const { field } = first;
      const operators = [first, ...others].map((op) => op.operator);
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `Cannot ${method} ${model}: its callback returned ${operators.length} operations on ${field} (${operators.join(', ')})`,
        {
          why: 'One MongoDB update takes one operation per field.',
          fix: repeatedFieldOpsFix(method, field, operators),
          meta: { problem: 'repeated-field-operation', model, method, field, operators },
        },
      );
    }
  }

  #compile(): MongoQueryPlan<Record<string, unknown>> {
    const model = this.#modelWithVariantFields();
    if (!model) {
      throw ormError('ORM.MODEL_UNKNOWN', `Unknown model: "${this.#modelName}".`, {
        meta: { model: this.#modelName },
      });
    }
    return compileMongoQuery(
      this.#collectionName,
      this.#state,
      this.#contract.storage.storageHash,
      model,
      this.#contract,
      this.#modelName,
    );
  }

  #wrapCommand(command: AnyMongoCommand, resultShape?: MongoResultShape): MongoQueryPlan<unknown> {
    return {
      collection: this.#collectionName,
      command,
      meta: this.#planMeta(),
      ...ifDefined('resultShape', resultShape),
    };
  }

  #executePlan(command: AnyMongoCommand): Promise<RuntimeStatementStats> {
    return this.#executor.execute(this.#wrapCommand(command));
  }

  async #drainPlan(command: AnyMongoCommand, resultShape?: MongoResultShape): Promise<unknown[]> {
    const plan = this.#wrapCommand(command, resultShape);
    const result = this.#executor.query(plan);
    const rows: unknown[] = [];
    for await (const row of result) {
      rows.push(row);
    }
    return rows;
  }

  #modelFields(): Record<string, ContractField> {
    return this.#modelWithVariantFields()?.fields ?? {};
  }

  #modelWithVariantFields(): ContractModel<MongoModelStorage> | undefined {
    const models = mongoModelsOf(this.#contract.domain, defaultMongoDomainNamespaceId);
    const model = models[this.#modelName];
    const variantRef =
      this.#variantValue === undefined ? undefined : model?.variants?.[this.#variantValue];
    if (model === undefined || variantRef === undefined) return model;
    const variant = models[variantRef.model];
    return variant === undefined
      ? model
      : {
          ...model,
          fields: { ...model.fields, ...variant.fields },
          storage: {
            ...model.storage,
            fields: { ...model.storage.fields, ...variant.storage.fields },
          },
        };
  }

  #documentIdField(): { readonly name: string; readonly field: ContractField } | undefined {
    const model = mongoModelsOf(this.#contract.domain, defaultMongoDomainNamespaceId)[
      this.#modelName
    ];
    return model === undefined ? undefined : ownDocumentIdFieldOf(model);
  }

  /** The pipeline takes a matched document that holds only fields the filter names for the one it inserts, and would write the `create` values over it. */
  #refuseAmbiguousInsert(filter: MongoFilterExpr, setByCreate: readonly string[]): void {
    const model = mongoModelsOf(this.#contract.domain, defaultMongoDomainNamespaceId)[
      this.#modelName
    ];
    const fixedByVariant =
      this.#variantValue === undefined ? undefined : model?.discriminator?.field;
    const allowed = new Set([
      DOCUMENT_ID,
      ...(fixedByVariant === undefined ? [] : [this.#storedPath(fixedByVariant)]),
    ]);
    const storage = this.#storedNames();
    const callerNames = (stored: readonly string[]) =>
      stored.map((name) => callerNameOfStoredName(storage, name));
    const filterFields = callerNames(
      [...new Set(fieldNamesIn(filter))].filter((name) => !allowed.has(name)),
    );
    if (filterFields.length === 0) return;
    const createFields = callerNames(setByCreate);
    const quoted = (names: readonly string[]) => names.map((name) => `"${name}"`).join(', ');
    throw ormError(
      'ORM.OPERATION_UNSUPPORTED',
      `upsert() on model "${this.#modelName}" cannot filter on ${quoted(filterFields)} besides its generated document id when create sets ${quoted(createFields)}, which has an update default`,
      {
        why: 'The update could not tell a document it matched from the one it inserts, and would write the create values over the matched one.',
        fix: `Leave ${quoted(createFields)} out of create; the client fills it. Filter on the document id alone only if the other conditions do not protect the document from being updated.`,
        meta: {
          method: 'upsert',
          reason: 'ambiguous-insert',
          model: this.#modelName,
          filterFields,
          createFields,
        },
      },
    );
  }

  #refuseNullDocumentId(): void {
    const id = this.#documentIdField();
    if (id !== undefined) this.#nullParam(id.field, id.name, 'write');
  }

  /** Refuses a document to insert without an `_id` when MongoDB would fill it with a value the contract does not describe. */
  #requireDocumentId(
    method: 'create' | 'createAll' | 'createAndCount' | 'upsert',
    document: Record<string, MongoValue>,
  ): Record<string, MongoValue> {
    if (Object.hasOwn(document, DOCUMENT_ID)) return document;
    const id = this.#documentIdField();
    if (id === undefined || mongoFillsDocumentId(id.field)) return document;
    const variantModel = this.#variantModelName();
    const subject =
      variantModel === undefined
        ? `model "${this.#modelName}"`
        : `variant "${variantModel}" of model "${this.#modelName}"`;
    throw ormError(
      'ORM.FIELD_REQUIRED',
      `${method}() on ${subject} has no value for the document id "${id.name}"`,
      {
        why: `"${id.name}" is stored as _id. MongoDB fills a missing _id with an ObjectId, and "${id.name}" is not an ObjectId.`,
        fix:
          method === 'upsert'
            ? `Give "${id.name}" a value in create, also when the filter names it.`
            : `Give "${id.name}" a value.`,
        meta: {
          method,
          model: this.#modelName,
          field: id.name,
          ...ifDefined('variant', this.#variantValue),
        },
      },
    );
  }

  #idFieldShape(): MongoFieldShape {
    const idField = this.#documentIdField()?.field;
    return idField
      ? contractFieldToMongoFieldShape(idField, {
          contract: this.#contract,
          collection: this.#collectionName,
        })
      : Object.freeze({ kind: 'unknown' as const });
  }

  #insertOneResultShape(): MongoResultShape {
    return freezeMongoResultShape({
      kind: 'document',
      fields: { insertedId: this.#idFieldShape(), document: this.#documentShape() },
    });
  }

  #insertManyResultShape(): MongoResultShape {
    return freezeMongoResultShape({
      kind: 'document',
      fields: {
        insertedIds: { kind: 'array', nullable: false, element: this.#idFieldShape() },
        documents: { kind: 'array', nullable: false, element: this.#documentShape() },
      },
    });
  }

  #documentShape(): MongoFieldShape {
    const shape = this.#modelResultShape();
    return shape.kind === 'document'
      ? { kind: 'document', nullable: false, fields: shape.fields, row: true }
      : { kind: 'unknown' };
  }

  /** The shape a write's returned document is decoded against: only the fields the selection keeps, so a field it drops is never decoded. */
  #modelResultShape(): MongoResultShape {
    const model = this.#modelWithVariantFields();
    if (!model) {
      return Object.freeze({ kind: 'unknown' as const });
    }
    const kept = keptStoredKeys(this.#state);
    return contractModelToMongoResultShape(model, {
      ...ifDefined('selection', kept === undefined ? undefined : [...kept]),
      modelName: this.#modelName,
      source: { contract: this.#contract, collection: this.#collectionName },
    });
  }

  #valueObjectAt(reference: ValueObjectReference): ContractValueObject | undefined {
    return valueObjectAt(this.#contract.storage, reference);
  }

  #compileWhereObject(data: Readonly<Record<string, unknown>>): MongoFilterExpr[] {
    const fields = this.#modelFields();
    for (const key of Object.keys(data)) {
      const found = this.#undefinedInFieldValue(
        data[key],
        Object.hasOwn(fields, key) ? fields[key] : undefined,
        key,
      );
      if (found !== undefined) throw undefinedFilterValue(this.#modelName, found);
    }
    const filters: MongoFilterExpr[] = [];
    for (const [key, value] of Object.entries(data)) {
      const storedName = storedNameOfCallerField(this.#storedNames(), key);
      const field = fields[key];
      if (Array.isArray(value)) rejectPlaceholderList(value, key);
      const compared =
        isMongoPreparedParamRef(value) && field?.type.kind === 'scalar'
          ? wherePlaceholder(value, this.#placeholderField(key, field, field.type.codecId), key)
          : this.#wrapFieldValue(value, field, key, 'filter');
      filters.push(whereEquality(storedName, field, compared));
    }
    return filters;
  }

  /**
   * The first `undefined` in a value compared with a field, read as the contract types the field: a scalar's value, as a `Json` value, is not looked into, except for the items of a list; a value object's keys are followed through its fields; a path the contract has no field for is looked into through plain objects and arrays.
   */
  #undefinedInFieldValue(
    value: unknown,
    field: ContractField | undefined,
    path: string,
  ): UndefinedAt | undefined {
    if (value === undefined) return { path };
    if (field === undefined) return undefinedInside(value, path);
    if (field.many && Array.isArray(value)) {
      const { many: _list, ...one } = field;
      return undefinedItem(value, path, (item, itemPath) =>
        this.#undefinedInFieldValue(item, one, itemPath),
      );
    }
    if (field.type.kind !== 'valueObject' || !isValueObjectInput(value)) return undefined;
    const voFields = this.#valueObjectAt(field.type)?.fields;
    if (voFields === undefined) return undefinedInside(value, path);
    for (const key of Object.keys(value)) {
      const found = this.#undefinedInFieldValue(
        value[key],
        Object.hasOwn(voFields, key) ? voFields[key] : undefined,
        `${path}.${key}`,
      );
      if (found !== undefined) return found;
    }
    return undefined;
  }

  /**
   * Refuses an `undefined` in the operand of a filter expression, before it is encoded: some operators and paths are sent without encoding, and the driver sends `undefined` as `null`. The operand of a comparison on a scalar field is a value, possibly `Json`, so only its top level and the items of a list are looked at; an operator document, such as the operand of `$elemMatch` or `$not`, and every operand on a path that is not a scalar field are looked into.
   */
  #assertNoUndefinedOperand(filter: MongoFilterExpr): void {
    const model = this.#modelName;
    filter.rewrite({
      field: (fieldFilter) => {
        const { field: path, op: operator } = fieldFilter;
        const value =
          fieldFilter.value instanceof MongoParamRef ? fieldFilter.value.value : fieldFilter.value;
        const field = this.#fieldAtPath(path);
        const found =
          field?.type.kind === 'scalar'
            ? undefinedInScalarOperand(operator, value, path)
            : undefinedInside(value, path);
        if (found !== undefined) {
          throw undefinedComparisonValue({ model, field: path, operator }, found);
        }
        return fieldFilter;
      },
      expr: (exprFilter) => {
        exprFilter.aggExpr.rewrite({
          literal: (literal) => {
            const found = undefinedInside(literal.value, '');
            if (found !== undefined) {
              throw undefinedComparisonValue({ model, operator: '$expr' }, found);
            }
            return literal;
          },
        });
        return exprFilter;
      },
    });
  }

  /**
   * Encodes the comparison values of a filter on a scalar field through the field's codec, as the object form of `where` and every update does. Without it a driver class such as an `ObjectId` would be copied into a plain object and match nothing.
   */
  #encodeFieldFilter(filter: MongoFieldFilter): MongoFieldFilter {
    const storedPath = this.#storedPath(filter.field);
    const field = this.#fieldAtPath(filter.field);
    if (field?.type.kind !== 'scalar') {
      this.#rejectNonScalarPlaceholder(filter.value, filter.field, field);
      return storedPath === filter.field
        ? filter
        : MongoFieldFilter.of(storedPath, filter.op, filter.value);
    }
    const placeholderField = this.#placeholderField(filter.field, field, field.type.codecId);
    const encode = (value: MongoValue): MongoValue => {
      if (value === null) return null;
      if (value instanceof MongoParamRef) {
        return value.codecId === undefined
          ? this.#wrapFieldValue(value.value, field, filter.field, 'filter')
          : value;
      }
      if (field.many && Array.isArray(value)) return value.map(encode);
      return this.#wrapFieldValue(value, field, filter.field, 'filter');
    };
    const operand = (value: MongoValue): MongoValue => {
      if (isMongoPreparedParamRef(value))
        return wherePlaceholder(value, placeholderField, filter.field);
      if (Array.isArray(value)) rejectPlaceholderList(value, filter.field);
      rejectPlaceholder(value, filter.field);
      return encode(value);
    };
    if (COMPARISON_OPERATORS.has(filter.op)) {
      return MongoFieldFilter.of(storedPath, filter.op, operand(filter.value));
    }
    if (MEMBERSHIP_OPERATORS.has(filter.op) && Array.isArray(filter.value)) {
      const values = filter.value;
      const encoded = values.map(operand);
      return encoded.every((value, index) => value === values[index]) && storedPath === filter.field
        ? filter
        : MongoFieldFilter.of(storedPath, filter.op, encoded);
    }
    rejectPlaceholder(filter.value, filter.field);
    return storedPath === filter.field
      ? filter
      : MongoFieldFilter.of(storedPath, filter.op, filter.value);
  }

  /**
   * A path that ends in a list index names one item of the list, so a placeholder there may be null exactly when the list's items may be.
   */
  #placeholderField(path: string, field: ContractField, codecId: string): WherePlaceholderField {
    const segments = path.split('.');
    const last = segments.at(-1);
    const list =
      last !== undefined && LIST_INDEX.test(last)
        ? this.#fieldAtPath(segments.slice(0, -1).join('.'))?.many
        : undefined;
    return {
      codecId,
      nullable: list ? list.elementNullable : field.nullable,
      list: Boolean(field.many),
    };
  }

  #rejectNonScalarPlaceholder(
    value: unknown,
    path: string,
    field: ContractField | undefined,
  ): void {
    const [head = path] = path.split('.');
    if (field === undefined && Object.hasOwn(this.#modelFields(), head)) {
      rejectUnknownPathPlaceholder(value, path);
    }
    if (field?.type.kind === 'valueObject') {
      rejectValueObjectPlaceholder(value, path, Boolean(field.many));
    }
    rejectPlaceholder(value, path);
  }

  #fieldAtPath(path: string): ContractField | undefined {
    const [head, ...rest] = path.split('.');
    const fields = this.#modelFields();
    let field: ContractField | undefined =
      head === undefined || !Object.hasOwn(fields, head) ? undefined : fields[head];
    for (const segment of rest) {
      if (field?.many && LIST_INDEX.test(segment)) {
        field = { ...field, many: false };
        continue;
      }
      if (field?.type.kind !== 'valueObject') return undefined;
      const valueObjectFields = this.#valueObjectAt(field.type)?.fields ?? {};
      field = Object.hasOwn(valueObjectFields, segment) ? valueObjectFields[segment] : undefined;
    }
    return field;
  }

  /**
   * A value written to a field is checked against the field's enum and must not be `null` unless the field is nullable; a value compared in a filter is not, so a filter can find stored values the contract does not allow.
   */
  #wrapFieldValue(
    value: unknown,
    field: ContractField | undefined,
    path: string,
    purpose: ValuePurpose,
  ): MongoValue {
    if (field === undefined) return ormParam(value, path);
    if (value === null) return this.#nullParam(field, path, purpose);

    if (field.type.kind === 'scalar') {
      if (purpose === 'write') this.#assertEnumValues(field, value, path);
      return this.#scalarParam(value, field, path, purpose);
    }

    if (field.type.kind === 'valueObject') {
      rejectValueObjectPlaceholder(value, path, Boolean(field.many));
      const voDef = this.#valueObjectAt(field.type);
      if (!voDef) return ormParam(value, path);

      if (field.many && Array.isArray(value)) {
        return value.map((item, index) =>
          item === null
            ? null
            : this.#wrapValueObject(
                blindCast<
                  Record<string, unknown>,
                  'non-null contract-typed value-object array elements are field-value records'
                >(item),
                voDef,
                `${path}.${index}`,
                purpose,
              ),
        );
      }
      return this.#wrapValueObject(
        blindCast<
          Record<string, unknown>,
          'contract-typed value-object input is a field-value record'
        >(value),
        voDef,
        path,
        purpose,
      );
    }

    return ormParam(value, path);
  }

  #nullParam(field: ContractField, path: string, purpose: ValuePurpose): null {
    if (purpose === 'write' && !field.nullable) {
      throw runtimeError(
        'RUNTIME.ENCODE_FAILED',
        `Failed to encode field ${path} in collection '${this.#collectionName}': the field is required and cannot be null`,
        { label: path, collection: this.#collectionName },
      );
    }
    return null;
  }

  /**
   * A contract without a collection validator (one read from a Prisma 6 schema) stores whatever reaches the driver, so a value outside the field's enum is refused here.
   */
  #assertEnumValues(field: ContractField, value: unknown, path: string): void {
    const valueSet = field.valueSet;
    if (valueSet === undefined || valueSet.entityKind !== 'enum' || value === null) return;
    const contractEnum =
      this.#contract.domain.namespaces[valueSet.namespaceId]?.enum?.[valueSet.entityName];
    const accessor = this.#enums[valueSet.namespaceId]?.[valueSet.entityName];
    if (contractEnum === undefined || accessor === undefined) return;
    const values: readonly unknown[] = field.many && Array.isArray(value) ? value : [value];
    const outside = values.findIndex((entry) => entry !== null && !accessor.has(entry));
    if (outside === -1) return;
    const received = values[outside];
    const described = accessor.values.map(describeValue);
    const list =
      described.length > 1
        ? `${described.slice(0, -1).join(', ')} and ${described.at(-1)}`
        : described.join('');
    throw runtimeError(
      'RUNTIME.ENCODE_FAILED',
      `Failed to encode field ${path} in collection '${this.#collectionName}': ${describeValue(received)} is not a value of enum ${valueSet.entityName}; the values are ${list}`,
      {
        label: path,
        collection: this.#collectionName,
        received,
        allowed: contractEnum.members.map((member) => member.value),
      },
    );
  }

  /**
   * A scalar field's value as parameters: a list field's array is encoded element by element through the element codec, so the codec never sees the whole list.
   */
  #scalarParam(
    value: unknown,
    field: ContractField,
    path: string,
    purpose: ValuePurpose,
  ): MongoValue {
    if (field.type.kind !== 'scalar') return ormParam(value, path);
    const codecId = field.type.codecId;
    if (field.many && Array.isArray(value)) {
      const acceptsNull = field.many.elementNullable || purpose === 'filter';
      return value.map((element, index) =>
        element === null && acceptsNull
          ? null
          : this.#fieldParam(element, codecId, `${path}.${index}`),
      );
    }
    return this.#fieldParam(value, codecId, path);
  }

  #fieldParam(value: unknown, codecId: string, path: string): MongoParamRef {
    return ormParam(value, path, { codecId, name: path, collection: this.#collectionName });
  }

  #wrapValueObject(
    data: Record<string, unknown>,
    voDef: ContractValueObject,
    path: string,
    purpose: ValuePurpose,
  ): Record<string, MongoValue> {
    const doc: Record<string, MongoValue> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const fieldDef = Object.hasOwn(voDef.fields, key) ? voDef.fields[key] : undefined;
      defineOwn(doc, key, this.#wrapFieldValue(value, fieldDef, `${path}.${key}`, purpose));
    }
    return doc;
  }

  #toDocument(data: Record<string, unknown>): Record<string, MongoValue> {
    const fields = this.#modelFields();
    const storage = this.#storedNames();
    const doc: Record<string, MongoValue> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const embedStoredName = Object.hasOwn(storage.embedStoredNames, key)
        ? storage.embedStoredNames[key]
        : undefined;
      if (embedStoredName !== undefined) {
        const embedded = storage.embedded(key);
        doc[embedStoredName] = ormParam(
          embedded === undefined
            ? value
            : mapEach(value, (row) => storedDocumentOfRow(row, embedded)),
          key,
        );
        continue;
      }
      doc[storedNameOfCallerField(storage, key)] = this.#wrapFieldValue(
        value,
        fields[key],
        key,
        'write',
      );
    }
    return doc;
  }

  #toSetFields(data: Record<string, unknown>): Record<string, MongoValue> {
    const fields = this.#modelFields();
    const storage = this.#storedNames();
    const result: Record<string, MongoValue> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const storedName = storedPathOfCallerPath(storage, key);
      if (storedName === '_id') {
        throw ormError('ORM.FIELD_IMMUTABLE', `Mutation payloads cannot modify \`${key}\``, {
          meta: { field: key },
        });
      }
      const isEmbed = Object.hasOwn(storage.embedStoredNames, key);
      const embedded = isEmbed ? storage.embedded(key) : undefined;
      result[storedName] = !isEmbed
        ? this.#wrapFieldValue(value, fields[key], key, 'write')
        : ormParam(
            embedded === undefined
              ? value
              : mapEach(value, (row) => storedDocumentOfRow(row, embedded)),
            key,
          );
    }
    return result;
  }

  /** The defaults generated for a document whose stored names are the keys of `storedValues`, keyed by field name. A default of the collection for a stored name this model does not store belongs to another model stored in the collection, and is left out. */
  #appliedDefaults(
    op: MutationDefaultsOp,
    storedValues: Readonly<Record<string, unknown>>,
    defaultValueCache: Map<string, unknown>,
  ): Record<string, unknown> {
    const applied =
      this.#mutationDefaults.applyMutationDefaults({
        op,
        namespace: UNBOUND_NAMESPACE_ID,
        entry: this.#collectionName,
        values: storedValues,
        defaultValueCache,
      }) ?? [];
    const { fieldNames } = this.#storedNames();
    return Object.fromEntries(
      applied.flatMap(({ field: storedName, value }) => {
        const fieldName = Object.hasOwn(fieldNames, storedName)
          ? fieldNames[storedName]
          : undefined;
        return fieldName === undefined ? [] : [[fieldName, value]];
      }),
    );
  }

  #withCreateDefaults(
    values: Record<string, unknown>,
    defaultValueCache: Map<string, unknown>,
  ): Record<string, unknown> {
    return {
      ...values,
      ...this.#appliedDefaults('create', this.#storedKeys(values), defaultValueCache),
    };
  }

  #withUpdateDefaults(
    updateDoc: Record<string, Record<string, MongoValue>>,
    defaultValueCache: Map<string, unknown>,
  ): Record<string, Record<string, MongoValue>> {
    const explicit = Object.fromEntries(
      [...topLevelUpdateFields(updateDoc)].map((field) => [field, true]),
    );
    const generated = this.#appliedDefaults('update', explicit, defaultValueCache);
    if (Object.keys(generated).length === 0) {
      return updateDoc;
    }
    return { ...updateDoc, $set: { ...updateDoc['$set'], ...this.#toSetFields(generated) } };
  }

  #stripUndefined(data: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) {
        defineOwn(result, key, value);
      }
    }
    return result;
  }

  #toUpdateDocument(data: Record<string, unknown>): Record<string, Record<string, MongoValue>> {
    return { $set: this.#toSetFields(data) };
  }

  #resolveUpdateDoc(
    method: UpdateMethod,
    dataOrCallback:
      | UpdateInput<TContract, ModelName, TVariantValue>
      | ((u: UpdateFieldAccessor<TContract, ModelName, TVariantValue>) => FieldOperation[]),
  ): Record<string, Record<string, MongoValue>> {
    if (typeof dataOrCallback === 'function') {
      const accessor = createFieldAccessor<
        TContract,
        ModelName,
        ExtractMongoCodecTypes<TContract>,
        TVariantValue
      >();
      const ops = dataOrCallback(accessor);
      this.#rejectDocumentIdOps(ops);
      this.#rejectRepeatedFieldOps(method, ops);
      if (ops.length === 0) {
        return { $set: {} };
      }
      return compileFieldOperations(
        ops,
        (field, value, operator) => this.#wrapFieldOpValue(field, value, operator),
        (field) => this.#storedPath(field),
      );
    }
    return this.#toUpdateDocument(
      blindCast<
        Record<string, unknown>,
        'partial Mongo update input is a model-field value record after callback narrowing'
      >(dataOrCallback),
    );
  }

  /**
   * `$set` carries the field's whole value; `$push`, `$addToSet`, `$pull`, `$inc` and `$mul` carry one element or number; `$pop` and `$unset` carry no field value and are not encoded.
   */
  #wrapFieldOpValue(path: string, value: MongoValue, operator: UpdateOperator): MongoValue {
    if (operator === '$unset' || operator === '$pop' || !(value instanceof MongoParamRef)) {
      return value;
    }
    const field = this.#fieldAtPath(path);
    if (field === undefined) return value;
    if (operator === '$set') return this.#wrapFieldValue(value.value, field, path, 'write');
    if (
      value.value === null &&
      field.many &&
      (field.many.elementNullable || operator === '$pull')
    ) {
      return null;
    }
    if (operator === '$pull') return this.#wrapFieldValue(value.value, field, path, 'filter');
    if (field.type.kind === 'scalar') {
      this.#assertEnumValues(field, field.many ? [value.value] : value.value, path);
      return this.#fieldParam(value.value, field.type.codecId, path);
    }
    if (field.type.kind === 'valueObject' && isUnknownRecord(value.value)) {
      const voDef = this.#valueObjectAt(field.type);
      if (voDef) return this.#wrapValueObject(value.value, voDef, path, 'write');
    }
    return value;
  }

  #mergeFilters(): MongoFilterExpr {
    if (this.#state.filters.length === 0) return all();
    const [single] = this.#state.filters;
    if (this.#state.filters.length === 1 && single) {
      return single;
    }
    return MongoAndExpr.of([...this.#state.filters]);
  }

  /**
   * Refuses a write whose filter has no condition: after `where({})`, a filter object that came out empty, or only `variant(...)`. `where(all())` lets a bulk write change every document; it does not choose a document for `updateFirst` or `deleteFirst`, before which the MongoDB ORM takes no `orderBy`, nor for `upsert`, which finds its document by the filter.
   */
  #requireFilters(method: FilteredWriteMethod): void {
    const { filters, variantFilter, whereAll } = this.#state;
    const hasCondition = filters.some(
      (filter) => filter !== variantFilter && !isTriviallyTrue(filter),
    );
    const oneDocument = method === 'updateFirst' || method === 'deleteFirst' || method === 'upsert';
    if (hasCondition || (whereAll && !oneDocument)) return;
    const model = this.#modelName;
    const variantNote =
      variantFilter === undefined
        ? ''
        : ' A variant names a kind of document, and does not count as a condition.';
    if (whereAll) {
      const why =
        method === 'upsert'
          ? 'upsert finds the document it updates by the filter, and where(all()) matches every document, so it names none: upsert would update any one document.'
          : `${method} changes the one document its filter names, and where(all()) matches every document, so it names none: the MongoDB ORM takes no orderBy before ${method}, so it would change any document.`;
      throw ormError(
        'ORM.WHERE_MISSING',
        `Cannot ${method} ${model}: where(all()) names no document`,
        {
          why: `${why}${variantNote}`,
          fix: `Add a where with a condition that names the document before ${method}(). where(all()) is for the writes that change every document: updateAll, updateAndCount, deleteAll and deleteAndCount.`,
          meta: { model, method },
        },
      );
    }
    const changes = oneDocument
      ? method === 'upsert'
        ? 'upsert finds the document it updates by the filter'
        : `${method} chooses the document it changes by the filter`
      : `${method} changes every document that matches the filter`;
    throw ormError('ORM.WHERE_MISSING', `Cannot ${method} ${model}: its filter has no condition`, {
      why: `${changes}, and this filter has no conditions.${variantNote}`,
      fix: oneDocument
        ? `Add a where with at least one condition that names the document before ${method}().`
        : `Add a where with at least one condition. To change every document on purpose, write where(all()) before ${method}().`,
      meta: { model, method },
    });
  }

  /** A write runs at once, so a placeholder a `where` kept is refused before it is sent. */
  #rejectFilterPlaceholders(methodName: string): void {
    for (const filter of this.#state.filters) {
      const placeholder = placeholderInFilter(filter);
      if (placeholder !== undefined) rejectPreparedWrite(methodName, placeholder);
    }
  }

  #rejectWindowing(methodName: string): void {
    if (
      this.#state.orderBy !== undefined ||
      this.#state.limit !== undefined ||
      this.#state.offset !== undefined
    ) {
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `${methodName}() does not support orderBy/offset/limit. Remove windowing before calling .${methodName}()`,
        { meta: { method: methodName, reason: 'windowing' } },
      );
    }
  }

  #rejectIncludes(methodName: string): void {
    if (this.#state.includes.length > 0) {
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `${methodName}() does not support .include(). Remove includes before calling .${methodName}()`,
        { meta: { method: methodName, reason: 'includes' } },
      );
    }
  }

  #planMeta(): PlanMeta {
    return {
      target: 'mongo',
      storageHash: this.#contract.storage.storageHash,
      lane: 'mongo-orm',
    };
  }

  #injectDiscriminator(data: Record<string, unknown>): Record<string, unknown> {
    if (!this.#variantValue) return data;
    const model = mongoModelsOf(this.#contract.domain, defaultMongoDomainNamespaceId)[
      this.#modelName
    ];
    if (!model?.discriminator) return data;
    return { ...data, [model.discriminator.field]: this.#variantValue };
  }

  #clone(
    overrides: Partial<MongoCollectionState>,
  ): MongoCollectionImpl<TContract, ModelName, TIncludes, TVariantValue, TSelected> {
    const instance = new MongoCollectionImpl<
      TContract,
      ModelName,
      TIncludes,
      TVariantValue,
      TSelected
    >(this.#ctx, this.#modelName, this.#enums);
    instance.#state = { ...this.#state, ...overrides };
    instance.#collectionName = this.#collectionName;
    instance.#variantValue = this.#variantValue;
    return instance;
  }

  #cloneAs<VNew extends string, SNew extends string>(
    overrides: Partial<MongoCollectionState>,
    variantValue: string | undefined,
  ): MongoCollectionImpl<TContract, ModelName, TIncludes, VNew, SNew> {
    const instance = new MongoCollectionImpl<TContract, ModelName, TIncludes, VNew, SNew>(
      this.#ctx,
      this.#modelName,
      this.#enums,
    );
    instance.#state = { ...this.#state, ...overrides };
    instance.#collectionName = this.#collectionName;
    instance.#variantValue = variantValue;
    return instance;
  }
}

/** A collection of `modelName` over the context's contract, which fills generated fields from the context's mutation defaults and checks written enum values against the context's enum accessors. */
export function createMongoCollection<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
  ModelName extends string & keyof MongoModelsMap<TContract>,
>(
  ctx: MongoCollectionContext<TContract>,
  modelName: ModelName,
): MongoCollection<TContract, ModelName> {
  return new MongoCollectionImpl(ctx, modelName, buildEnumAccessors(ctx.context));
}
