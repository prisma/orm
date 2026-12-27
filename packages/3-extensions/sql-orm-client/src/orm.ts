import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { objectMemberNames } from '@internal/sql-operations/family-wiring';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import type { SqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { aggregateOperationNames } from './aggregate-operations';
import { type Collection, CollectionBase, reservedCollectionMemberNames } from './collection';
import { collectionTargetOf } from './collection-contract';
import type { WithVariantState } from './collection-internal-types';
import { collectionMethodTables } from './collection-methods';
import { ormError } from './orm-errors';
import { domainModelNamesInNamespace, domainModelTableInNamespace } from './storage-resolution';
import type {
  CollectionContext,
  CollectionModelName,
  CollectionTarget,
  CollectionTargetOf,
  CollectionTypeState,
  DefaultCollectionTypeState,
  InferRootRow,
  RuntimeQueryable,
  VariantModelRow,
  WithNsId,
} from './types';

export interface OrmOptions<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
> {
  readonly runtime: RuntimeQueryable;
  readonly collections?: TCollections;
  readonly implicitTransactionOptions?: CollectionContext<TContract>['implicitTransactionOptions'];
  readonly context: ExecutionContext<TContract>;
}

type ModelNames<TContract extends Contract<SqlStorage>> = CollectionModelName<TContract>;

type AnyCollectionClass = new (...args: never[]) => object;

type ContractModels<
  TContract extends Contract<SqlStorage>,
  Ns extends keyof TContract['domain']['namespaces'],
> = TContract['domain']['namespaces'][Ns]['models'];

type VariantBaseNames<TContract extends Contract<SqlStorage>> = {
  [Ns in keyof TContract['domain']['namespaces']]: {
    [M in keyof ContractModels<TContract, Ns> & string]: ContractModels<TContract, Ns>[M] extends {
      readonly base: { readonly model: infer Base extends string };
    }
      ? { readonly variant: M; readonly base: Base }
      : never;
  }[keyof ContractModels<TContract, Ns> & string];
}[keyof TContract['domain']['namespaces']];

type VariantCollectionClassRefused<
  Variant extends string,
  Base extends string,
> = `'${Variant}' is a variant of '${Base}': register the collection class for '${Base}'`;

export type VariantCollectionClassesRefused<TContract extends Contract<SqlStorage>> = {
  readonly [V in VariantBaseNames<TContract> as V['variant']]?: VariantCollectionClassRefused<
    V['variant'],
    V['base']
  >;
};

/**
 * Custom collection classes keyed by model name, as `orm({ collections })` and the clients take them. A variant model takes no class: register the class for its base model.
 */
export type CollectionClasses<TContract extends Contract<SqlStorage>> = Partial<
  Record<string, AnyCollectionClass>
> &
  VariantCollectionClassesRefused<TContract>;

/** No custom collection classes: the default of `orm()` and of every client type. */
export type NoCollectionClasses = Record<never, never>;

type CustomCollectionForKey<
  TCollections extends Partial<Record<string, AnyCollectionClass>>,
  Key extends string,
> = Key extends keyof TCollections
  ? TCollections[Key] extends AnyCollectionClass
    ? InstanceType<TCollections[Key]>
    : never
  : never;

type NarrowedValue<Target> =
  Target extends CollectionTarget<string, string, infer Value extends string> ? Value : never;

/** The collection of the variant model `Variant`: its base model's collection narrowed to the variant, as `variant()` gives it. */
export type VariantCollection<
  TContract extends Contract<SqlStorage>,
  Variant extends string,
  NsId extends string,
> = Collection<
  TContract,
  CollectionTargetOf<TContract, Variant, NsId>['model'],
  VariantModelRow<
    TContract,
    CollectionTargetOf<TContract, Variant, NsId>['model'],
    NarrowedValue<CollectionTargetOf<TContract, Variant, NsId>>,
    CollectionTargetOf<TContract, Variant, NsId>['namespace']
  >,
  WithVariantState<
    WithNsId<DefaultCollectionTypeState, CollectionTargetOf<TContract, Variant, NsId>['namespace']>,
    NarrowedValue<CollectionTargetOf<TContract, Variant, NsId>>
  >
>;

// The `NsId` coordinate is threaded into the collection (and its `InferRootRow`)
// so the read row AND the create/update/where input types resolve the model's
// fields within its namespace (per-namespace domain block + nested
// `FieldOutputTypes[NsId]`).
type ModelCollection<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
  NsId extends string,
  ModelName extends ModelNames<TContract>,
> = [CustomCollectionForKey<TCollections, ModelName>] extends [never]
  ? CollectionTargetOf<TContract, ModelName, NsId>['variantValue'] extends string
    ? VariantCollection<TContract, ModelName, NsId>
    : Collection<
        TContract,
        ModelName,
        InferRootRow<TContract, ModelName, NsId>,
        WithNsId<DefaultCollectionTypeState, NsId>
      >
  : CustomCollectionForKey<TCollections, ModelName>;

type NamespaceModelNames<
  TContract extends Contract<SqlStorage>,
  NsId extends keyof TContract['domain']['namespaces'],
> = keyof TContract['domain']['namespaces'][NsId]['models'] & string & ModelNames<TContract>;

// The model collections of a single domain namespace, keyed by bare model
// name. Lets callers reach a model by its namespace coordinate
// (`orm.<ns>.<Model>`). Enums are not adjacent to models here — they live on
// the `db.enums` facade member, lane-agnostic contract metadata.
export type OrmNamespace<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
  NsId extends keyof TContract['domain']['namespaces'],
> = {
  [K in NamespaceModelNames<TContract, NsId>]: ModelCollection<
    TContract,
    TCollections,
    NsId & string,
    K
  >;
};

type NamespacedClientMap<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
> = {
  [Ns in keyof TContract['domain']['namespaces']]: OrmNamespace<TContract, TCollections, Ns>;
};

type OrmClient<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
> = NamespacedClientMap<TContract, TCollections>;

/**
 * Reject a contributed aggregate operation named like a member every collection has in Prisma 8.0, or a name in `objectMemberNames`: a member every object inherits from `Object.prototype`, or `then`, which would make every collection thenable. Aggregate operations surface as reducer methods on the collection, beside its members, so a same-named operation would shadow the member.
 */
function assertAggregateOperationsNotReserved(registry: SqlAggregateDescriptorRegistry): void {
  for (const operation of aggregateOperationNames(registry)) {
    if (!reservedCollectionMemberNames.has(operation) && !objectMemberNames.has(operation)) {
      continue;
    }
    throw ormError(
      'ORM.AGGREGATE_OPERATION_RESERVED',
      `Aggregate operation '${operation}' is reserved: the name is a member every collection has.`,
      {
        why: 'Aggregate operations surface as reducer methods on the collection, in one namespace with the query-builder members; a same-named operation would shadow the member it collides with.',
        nextActions: [
          { kind: 'user-choice', label: 'Rename the contributed aggregate operation.' },
        ],
        meta: { operation },
      },
    );
  }
}

export function orm<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
>(options: OrmOptions<TContract, TCollections>): OrmClient<TContract, TCollections> {
  const { runtime, collections, context } = options;
  assertAggregateOperationsNotReserved(context.aggregateDescriptors);
  collectionMethodTables(context);
  const contract = context.contract;
  const ctx: CollectionContext<TContract> = {
    runtime,
    context,
    implicitTransactionOptions: options.implicitTransactionOptions,
  };
  const collectionRegistry = checkCollectionClasses(contract, collections);

  type AnyCollection = Collection<TContract, string, unknown, CollectionTypeState>;

  function buildCollection(namespaceId: string, modelName: string): AnyCollection {
    const target = collectionTargetOf(contract, namespaceId, modelName);
    if (target.variantValue !== undefined) {
      const base = blindCast<
        { variant(value: string): AnyCollection },
        'the collection of a base model takes the value of each of its variants'
      >(buildCollection(target.namespaceId, target.modelName));
      return base.variant(target.variantValue);
    }
    const tableName = domainModelTableInNamespace(contract, namespaceId, modelName);
    const CollectionClass = collectionRegistry.get(modelName) ?? CollectionBase;
    const CollectionCtor = blindCast<
      new (
        ctx: CollectionContext<TContract>,
        modelName: string,
        options?: Record<string, unknown>,
      ) => AnyCollection,
      'a registered collection class is a Collection subclass constructor'
    >(CollectionClass);
    return new CollectionCtor(ctx, modelName, {
      registry: collectionRegistry,
      namespaceId,
      ...(tableName !== undefined ? { tableName } : {}),
    });
  }

  const namespaceFacets = new Map<string, object>();

  function namespaceFacet(namespaceId: string): object {
    const cached = namespaceFacets.get(namespaceId);
    if (cached) {
      return cached;
    }
    const facetModelNames = new Set(domainModelNamesInNamespace(contract, namespaceId));
    const facetCache = new Map<string, AnyCollection>();
    const facet = new Proxy(
      {},
      {
        get(_facetTarget, modelProp: string | symbol): unknown {
          if (typeof modelProp !== 'string') {
            return undefined;
          }
          if (!facetModelNames.has(modelProp)) {
            return undefined;
          }
          const hit = facetCache.get(modelProp);
          if (hit) {
            return hit;
          }
          const collection = buildCollection(namespaceId, modelProp);
          facetCache.set(modelProp, collection);
          return collection;
        },
      },
    );
    namespaceFacets.set(namespaceId, facet);
    return facet;
  }

  return new Proxy({} as OrmClient<TContract, TCollections>, {
    get(_target, prop: string | symbol): unknown {
      if (typeof prop !== 'string') {
        return undefined;
      }

      return Object.hasOwn(contract.domain.namespaces, prop) ? namespaceFacet(prop) : undefined;
    },
  });
}

/**
 * Checks that each custom collection class is a `Collection` subclass registered under a model the contract has, and returns the classes by model name. `orm()` calls it, and a client calls it when it is created, so a wrong class fails there and not on the first query.
 */
export function checkCollectionClasses<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
>(
  contract: TContract,
  collections: TCollections | undefined,
): ReadonlyMap<string, AnyCollectionClass> {
  const registry = new Map<string, AnyCollectionClass>();
  if (!collections) {
    return registry;
  }

  const namespaces = Object.values(contract.domain.namespaces);
  for (const [key, collectionClass] of Object.entries(collections)) {
    if (!collectionClass) {
      continue;
    }
    if (!isCollectionClass(collectionClass)) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `Custom collection '${key}' must be a Collection class (constructor), not an instance`,
        { meta: { method: 'orm', argument: 'collections', key } },
      );
    }
    const models = namespaces.flatMap(({ models }) => {
      const model = Object.hasOwn(models, key) ? models[key] : undefined;
      return model === undefined ? [] : [model];
    });
    if (models.length === 0) {
      const available = new Set(namespaces.flatMap(({ models }) => Object.keys(models)));
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `No model found for custom collection '${key}'. Available models: ${[...available].join(', ')}`,
        { meta: { method: 'orm', argument: 'collections', key } },
      );
    }
    const base = models.find((model) => model.base !== undefined)?.base;
    if (base !== undefined) {
      const baseModel = contract.domain.namespaces[base.namespace]?.models[base.model];
      assertDefined(
        baseModel,
        `Variant '${key}' names base '${base.model}', which the contract lacks`,
      );
      const variantValue = Object.entries(baseModel.variants ?? {}).find(
        ([, variant]) => variant.model === key,
      )?.[0];
      assertDefined(variantValue, `Base '${base.model}' does not list variant '${key}'`);
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `'${key}' is a variant of '${base.model}': register the collection class for '${base.model}'`,
        {
          why: `A collection class is registered for the base model; a variant is reached through it with variant('${variantValue}').`,
          nextActions: [
            {
              kind: 'user-choice',
              label: `Register the class for '${base.model}': collections: { ${base.model}: ... }.`,
            },
          ],
          meta: { method: 'orm', argument: 'collections', key, base: base.model },
        },
      );
    }
    registry.set(key, collectionClass);
  }

  return registry;
}

function isCollectionClass(value: unknown): value is AnyCollectionClass {
  if (typeof value !== 'function') {
    return false;
  }
  const candidate = value as { prototype?: unknown };
  if (!candidate.prototype || typeof candidate.prototype !== 'object') {
    return false;
  }
  return candidate.prototype instanceof CollectionBase;
}
