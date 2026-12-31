import type { CollectionName, MongoContract, MongoModelsMap } from '@internal/mongo-contract';
import { createFieldAccessor, type FieldAccessor, type LeafExpression } from './field-accessor';
import { ormError } from './orm-errors';
import type { ModelNestedShape } from './resolve-path';
import { rootModelNameIn } from './root-model-name-in';
import type { DocField, DocShape, ModelToDocShape } from './types';

type RootModelCollection<TModel> = TModel extends
  | { readonly base: unknown }
  | { readonly owner: string }
  ? never
  : TModel extends { readonly storage: { readonly collection: infer Name extends string } }
    ? Name
    : never;

/** The name of the root model stored in the collection, or a union of names if it stores several. A root model is one that is neither a variant nor embedded. */
export type ModelOf<
  TContract extends MongoContract,
  Collection extends string,
> = string extends keyof MongoModelsMap<TContract>
  ? string
  : {
      [Model in keyof MongoModelsMap<TContract> & string]: Collection extends RootModelCollection<
        MongoModelsMap<TContract>[Model]
      >
        ? Model
        : never;
    }[keyof MongoModelsMap<TContract> & string];

/**
 * Object returned by the user from the `on(...)` callback. Each side is
 * a `LeafExpression` produced by property access on the corresponding
 * `FieldAccessor` (`local._id`, `foreign.customerId`, etc.). Carrying
 * `LeafExpression` rather than the broader `TypedAggExpr` is what makes
 * non-leaf returns (e.g. `fn.toUpper(local._id)`) a compile-time error
 * without per-field operator gating — `LeafExpression` carries `_path`,
 * `TypedAggExpr` does not (see field-accessor.ts L47–L82).
 */
export interface LookupOnResult {
  readonly local: LeafExpression<DocField>;
  readonly foreign: LeafExpression<DocField>;
}

/**
 * Marker brand on the captured spec returned by the `lookup(...)`
 * callback. The phantom `_brand` literal lets `PipelineChain.lookup`
 * accept the result of `from(...).on(...).as(...)` without exposing the
 * internal field shape to user code, and prevents accidental
 * construction of a malformed spec by hand.
 */
export type LookupResultBrand = 'mongo-query-builder/lookup-result@1';

/**
 * Captured output of the inner `from(name).on(cb).as(name)` chain.
 * `PipelineChain.lookup` constructs the `MongoLookupStage` from it and
 * threads `ModelArrayField<ModelName>` into the resulting `Shape` so
 * the resolver yields `Array<ForeignRow>`.
 *
 * Type parameters carry the foreign collection's literal `Collection`, the
 * resolved foreign model name `ModelName`, and the `As` literal so
 * `PipelineChain.lookup`'s return type can encode the result-row
 * promotion precisely.
 */
export interface LookupResult<
  Collection extends string,
  ModelName extends string,
  As extends string,
> {
  readonly _brand: LookupResultBrand;
  readonly _root: Collection;
  readonly _model: ModelName;
  readonly _localField: string;
  readonly _foreignField: string;
  readonly _as: As;
}

/**
 * Builder returned by `from(name).on(cb)`. Carries the foreign collection /
 * model literals plus the captured local / foreign paths, and exposes
 * `.as(name)` to finalise the spec with the user-chosen field name.
 */
export interface LookupBuilderWithKey<Collection extends string, ModelName extends string> {
  as<As extends string>(name: As): LookupResult<Collection, ModelName, As>;
}

/**
 * Builder returned by `from(name)`. Carries the foreign collection / model
 * literals and the local pipeline's `Shape` / nested shape so the
 * `on(...)` callback's `local` and `foreign` accessors are typed
 * narrowly.
 *
 * `on(cb)` runs the user's callback to capture the leaf paths and
 * returns a `LookupBuilderWithKey` that exposes `.as(name)`.
 */
export interface LookupBuilder<
  TContract extends MongoContract,
  Shape extends DocShape,
  Nested extends Record<string, DocField>,
  Collection extends string,
  ModelName extends string,
> {
  on(
    cb: (
      local: FieldAccessor<Shape, Nested>,
      foreign: ModelName extends keyof MongoModelsMap<TContract> & string
        ? FieldAccessor<
            ModelToDocShape<TContract, ModelName>,
            ModelNestedShape<TContract, ModelName>
          >
        : never,
    ) => LookupOnResult,
  ): LookupBuilderWithKey<Collection, ModelName>;
}

/**
 * Type of the `from` callable passed to `PipelineChain.lookup`'s outer
 * callback. The generic argument is inferred from a string-literal
 * argument (the same pattern as `mongoQuery({ context }).from('orders')`),
 * which grounds `Collection` into the returned `LookupBuilder` *before*
 * the inner `on(...)` callback is type-checked. This sequential
 * inference is what makes `foreign` resolve narrowly to the foreign
 * model's `FieldAccessor` (verified in the R1.5 spike — see spec § Open
 * Questions / Resolved decisions).
 *
 * Throws for a collection that stores several root models, because nothing in its documents tells them apart. To join such a collection, add the `$lookup` stage yourself with `.pipe(stage)`.
 */
export type LookupFrom<
  TContract extends MongoContract,
  Shape extends DocShape,
  Nested extends Record<string, DocField>,
> = <Collection extends CollectionName<TContract>>(
  name: Collection,
) => LookupBuilder<TContract, Shape, Nested, Collection, ModelOf<TContract, Collection>>;

/**
 * Construct the `from` callable for `PipelineChain.lookup`. The contract
 * is captured so `from(name)` can find the root model stored in the
 * collection at runtime and assemble a `LookupResult` for the outer
 * `lookup` to consume.
 *
 * The `Shape`/`Nested` generics are erased at runtime — they exist only
 * to type the local accessor inside the user's `on(...)` callback. The
 * contract value at runtime carries the real model lookup table.
 */
export function createLookupFrom<
  TContract extends MongoContract,
  Shape extends DocShape,
  Nested extends Record<string, DocField>,
>(contract: TContract): LookupFrom<TContract, Shape, Nested> {
  const callable = ((collection) => {
    return createLookupBuilder({
      foreignCollection: collection,
      modelName: rootModelNameIn(contract, collection, 'from() inside lookup()'),
    });
    // The runtime callable accepts a single `string` and returns a
    // generic `LookupBuilder`; the literal `Collection` / `ModelName`
    // generics on `LookupFrom` are erased at runtime and re-asserted
    // here so the surface contract is what the consumer actually sees.
  }) as LookupFrom<TContract, Shape, Nested>;
  return callable;
}

interface LookupBuilderRuntimeState {
  readonly foreignCollection: string;
  readonly modelName: string;
}

function createLookupBuilder<
  TContract extends MongoContract,
  Shape extends DocShape,
  Nested extends Record<string, DocField>,
  Collection extends string,
  ModelName extends string,
>(
  state: LookupBuilderRuntimeState,
): LookupBuilder<TContract, Shape, Nested, Collection, ModelName> {
  return {
    on(cb) {
      const localAccessor = createFieldAccessor<Shape, Nested>();
      // Foreign accessor is built unparameterised at runtime — the codec
      // metadata is type-only, and `_path` (the only thing we read off
      // either side) is filled by property access regardless of the
      // generic parameters. The narrow generic on the callback signature
      // is what gives the user the foreign model's keys at compile time.
      const foreignAccessor = createFieldAccessor<DocShape, Record<string, DocField>>();
      const result = cb(localAccessor, foreignAccessor as Parameters<typeof cb>[1]);
      assertLeafExpression(result.local, 'local');
      assertLeafExpression(result.foreign, 'foreign');
      return createLookupBuilderWithKey<Collection, ModelName>({
        ...state,
        localField: result.local._path,
        foreignField: result.foreign._path,
      });
    },
  };
}

interface LookupBuilderWithKeyRuntimeState extends LookupBuilderRuntimeState {
  readonly localField: string;
  readonly foreignField: string;
}

function createLookupBuilderWithKey<Collection extends string, ModelName extends string>(
  state: LookupBuilderWithKeyRuntimeState,
): LookupBuilderWithKey<Collection, ModelName> {
  return {
    as<As extends string>(name: As): LookupResult<Collection, ModelName, As> {
      return {
        _brand: 'mongo-query-builder/lookup-result@1',
        // The `Collection` / `ModelName` literal generics are erased at
        // runtime; the runtime state holds the same strings as plain
        // `string`. Re-brand so consumers (the lookup-stage builder)
        // can read the literals back without a downstream cast.
        _root: state.foreignCollection as Collection,
        _model: state.modelName as ModelName,
        _localField: state.localField,
        _foreignField: state.foreignField,
        _as: name,
      };
    },
  };
}

/**
 * Defensive runtime guard catching the case where a user returns a
 * non-`LeafExpression` from the `on(...)` callback (e.g. by casting
 * around the type system, or threading a value in from outside the
 * callback). Compile-time gating via `LookupOnResult`'s `LeafExpression`
 * type already rejects `fn.<op>(…)` returns at the type level — this
 * guard is the runtime backstop matching the defensive style of
 * `deconstructFindAndModifyChain` in builder.ts.
 */
function assertLeafExpression(
  value: LeafExpression<DocField>,
  side: 'local' | 'foreign',
): asserts value is LeafExpression<DocField> {
  if (!value || typeof value._path !== 'string' || value._path.length === 0) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `lookup().on() ${side} side must return a leaf field reference (e.g. \`${side}.<field>\`). ` +
        'Aggregation expressions and computed values are not supported.',
    );
  }
}

/**
 * Extract the runtime metadata from a `LookupResult` for `PipelineChain
 * .lookup` to construct the `MongoLookupStage`. The internal fields are
 * intentionally underscore-prefixed and brand-checked here so user code
 * cannot synthesise a fake spec; this is the single ingress point.
 */
export function extractLookupResult(result: LookupResult<string, string, string>): {
  readonly foreignCollection: string;
  readonly localField: string;
  readonly foreignField: string;
  readonly as: string;
  readonly modelName: string;
} {
  if (result?._brand !== 'mongo-query-builder/lookup-result@1') {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      'lookup() callback must return the result of `from(name).on(cb).as(name)`. ' +
        'Returning a hand-rolled options object is not supported.',
    );
  }
  return {
    foreignCollection: result._root,
    localField: result._localField,
    foreignField: result._foreignField,
    as: result._as,
    modelName: result._model,
  };
}
