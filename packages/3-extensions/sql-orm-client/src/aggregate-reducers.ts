import type { SqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import { aggregateOperationNames } from './aggregate-operations';

type Reducer = (field?: string) => unknown;
type Constructor<Args extends unknown[], Instance> = new (...args: Args) => Instance;
/** Any class. */
type Class = { readonly prototype: object };
/** A function that `Reflect.construct` only reads the prototype of. */
type Target = () => void;

const reducersInherited = Symbol('reducersInherited');

export interface AggregateReducersOptions {
  /** The prototype of the class every collection class extends. */
  readonly base: () => object;
  /** Whether every collection has a member of this name, which no operation can take. */
  readonly isMember: (operation: string) => boolean;
  readonly reduce: (collection: object, operation: string, field: string | undefined) => unknown;
}

/**
 * Gives a collection one include-scalar reducer per operation the composed registry contributes: the runtime mirror of the contract's emitted aggregate map, which types the reducers as `AggregateIncludeReducers` on the public `Collection` surface. Their names are the registry's, so no class declares them.
 *
 * A name every collection has as a member, or every object, gets no reducer; ORM composition refuses it with `ORM.AGGREGATE_OPERATION_RESERVED`. A member a custom collection class declares, at any depth, keeps its name, and the operation gets no reducer there. A method of the base class that is not reserved, which a later 8.x release may add, is shadowed by the reducer, so an extension that already used the name keeps working; such a member must be a method, because an instance field is the instance's own property and keeps its name.
 */
export class AggregateReducers {
  readonly #options: AggregateReducersOptions;
  readonly #targets = new WeakMap<SqlAggregateDescriptorRegistry, WeakMap<object, Target>>();

  constructor(options: AggregateReducersOptions) {
    this.#options = options;
  }

  /**
   * Does `new CollectionClass(...args)`, for a class whose constructor calls {@link addTo}. The collection inherits its reducers from a prototype between it and the class, made once per class and registry, because giving each collection of its own costs more than the rest of its construction, and a query constructs several.
   */
  construct<Args extends unknown[], Instance extends object>(
    CollectionClass: Constructor<Args, Instance>,
    registry: SqlAggregateDescriptorRegistry,
    ...args: Args
  ): Instance {
    return Reflect.construct(CollectionClass, args, this.#targetOf(CollectionClass, registry));
  }

  /** Gives reducers to a collection that a caller constructed with `new`. */
  addTo(collection: object, registry: SqlAggregateDescriptorRegistry): void {
    if (reducersInherited in collection) return;
    for (const operation of this.#operationsOf(Object.getPrototypeOf(collection), registry)) {
      define(collection, operation, this.#reducerOf(collection, operation));
    }
  }

  #targetOf(CollectionClass: Class, registry: SqlAggregateDescriptorRegistry): Target {
    let byClass = this.#targets.get(registry);
    if (byClass === undefined) {
      byClass = new WeakMap();
      this.#targets.set(registry, byClass);
    }
    let target = byClass.get(CollectionClass);
    if (target === undefined) {
      target = this.#createTarget(CollectionClass, registry);
      byClass.set(CollectionClass, target);
    }
    return target;
  }

  #createTarget(CollectionClass: Class, registry: SqlAggregateDescriptorRegistry): Target {
    const prototype: object = Object.create(CollectionClass.prototype);
    define(prototype, 'constructor', CollectionClass);
    define(prototype, reducersInherited, true);
    const reducerOf = (collection: object, operation: string) =>
      this.#reducerOf(collection, operation);
    for (const operation of this.#operationsOf(CollectionClass.prototype, registry)) {
      Object.defineProperty(prototype, operation, {
        // The first read makes the reducer the collection's own, so that it stays the same function and works when it is taken off the collection.
        // biome-ignore lint/plugin/no-per-call-hidden-class: made once per collection class and client
        get(this: object) {
          const reducer = reducerOf(this, operation);
          define(this, operation, reducer);
          return reducer;
        },
        // biome-ignore lint/plugin/no-per-call-hidden-class: made once per collection class and client
        set(this: object, value: unknown) {
          define(this, operation, value);
        },
        enumerable: false,
        configurable: true,
      });
    }
    function target() {}
    target.prototype = prototype;
    return target;
  }

  #reducerOf(collection: object, operation: string): Reducer {
    const { reduce } = this.#options;
    return (field) => reduce(collection, operation, field);
  }

  #operationsOf(prototype: unknown, registry: SqlAggregateDescriptorRegistry): readonly string[] {
    return aggregateOperationNames(registry).filter(
      (operation) =>
        !this.#options.isMember(operation) && !this.#declaredByCustomClass(prototype, operation),
    );
  }

  #declaredByCustomClass(classPrototype: unknown, name: string): boolean {
    const base = this.#options.base();
    for (
      let prototype = classPrototype;
      typeof prototype === 'object' && prototype !== null && prototype !== base;
      prototype = Object.getPrototypeOf(prototype)
    ) {
      if (Object.hasOwn(prototype, name)) return true;
    }
    return false;
  }
}

function define(target: object, name: string | symbol, value: unknown): void {
  Object.defineProperty(target, name, {
    value,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}
