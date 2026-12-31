import type { SqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import { aggregateOperationNames } from './aggregate-operations';

export interface AggregateReducersOptions {
  /** The prototype of the class every collection class extends. */
  readonly base: () => object;
  /** Whether every collection has a member of this name, which no operation can take. */
  readonly isMember: (operation: string) => boolean;
  readonly reduce: (collection: object, operation: string, field: string | undefined) => unknown;
}

interface ReducerNames {
  readonly all: readonly string[];
  /** Identifies this set of names: registries with the same names, in any order, have equal keys. */
  readonly key: string;
}

/**
 * Gives collections one include-scalar reducer per operation the composed registry contributes: the runtime mirror of the contract's emitted aggregate map, which types the reducers as `AggregateIncludeReducers` on the public `Collection` surface. Their names are the registry's, so no class declares them.
 *
 * A name every collection has as a member, or every object, gets no reducer; ORM composition refuses it with `ORM.AGGREGATE_OPERATION_RESERVED`. A member a custom collection class declares, at any depth, keeps its name, and the operation gets no reducer there. A method of the base class that is not reserved, which a later 8.x release may add, is shadowed by the reducer, so an extension that already used the name keeps working; such a member must be a method, because an instance field is the instance's own property and keeps its name.
 */
export class AggregateReducers {
  readonly #options: AggregateReducersOptions;
  /** By the class, and by the names of the reducers. */
  readonly #prototypes = new WeakMap<object, Map<string, object>>();
  readonly #reducerNamesByRegistry = new WeakMap<SqlAggregateDescriptorRegistry, ReducerNames>();

  constructor(options: AggregateReducersOptions) {
    this.#options = options;
  }

  /**
   * The object that collections of one class get as their prototype. It has the reducers and inherits from the prototype of the class. Every client whose registry has the same operations shares it, so that a mock of one of its methods reaches the collections of all of them.
   *
   * It is made once, because a query constructs several collections, and giving each one reducers of its own costs more than the rest of its construction. {@link defineOwnReducers} does that where it is needed.
   */
  prototypeFor(classPrototype: object, registry: SqlAggregateDescriptorRegistry): object {
    const names = this.#reducerNames(registry);
    let byNames = this.#prototypes.get(classPrototype);
    if (byNames === undefined) {
      byNames = new Map();
      this.#prototypes.set(classPrototype, byNames);
    }
    const key = names.key;
    let prototype = byNames.get(key);
    if (prototype === undefined) {
      prototype = this.#createPrototype(classPrototype, names.all);
      byNames.set(key, prototype);
    }
    return prototype;
  }

  #createPrototype(classPrototype: object, names: readonly string[]): object {
    const { reduce } = this.#options;
    const prototype: object = Object.create(classPrototype);
    for (const operation of names) {
      if (this.#declaredByCustomClass(classPrototype, operation)) continue;
      Object.defineProperty(prototype, operation, {
        // An ordinary method, because mocking tools such as `mock.method` of `node:test` refuse a getter.
        value(this: object | undefined, field?: string) {
          return reduce(this ?? {}, operation, field);
        },
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
    return prototype;
  }

  /**
   * Gives a collection reducers of its own, which work when they are taken off it, as in `include('posts', ({ count }) => count())`. Only a collection in an `include` callback needs them, because a reducer throws anywhere else.
   */
  defineOwnReducers(
    collection: object,
    classPrototype: object,
    registry: SqlAggregateDescriptorRegistry,
  ): void {
    const { reduce } = this.#options;
    for (const operation of this.#reducerNames(registry).all) {
      if (
        Object.hasOwn(collection, operation) ||
        this.#declaredByCustomClass(classPrototype, operation)
      ) {
        continue;
      }
      const reducer = (field?: string) => reduce(collection, operation, field);
      Object.defineProperty(collection, operation, {
        value: reducer,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
  }

  #reducerNames(registry: SqlAggregateDescriptorRegistry): ReducerNames {
    let names = this.#reducerNamesByRegistry.get(registry);
    if (names === undefined) {
      const all = aggregateOperationNames(registry).filter(
        (operation) => !this.#options.isMember(operation),
      );
      names = { all, key: JSON.stringify([...all].sort()) };
      this.#reducerNamesByRegistry.set(registry, names);
    }
    return names;
  }

  #declaredByCustomClass(classPrototype: object, name: string): boolean {
    const base = this.#options.base();
    for (
      let prototype: unknown = classPrototype;
      typeof prototype === 'object' && prototype !== null && prototype !== base;
      prototype = Object.getPrototypeOf(prototype)
    ) {
      if (Object.hasOwn(prototype, name)) return true;
    }
    return false;
  }
}
