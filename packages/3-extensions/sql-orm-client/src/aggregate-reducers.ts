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
  /** Those for which the base class has a method of its own, so that its collections can't inherit the reducer. */
  readonly takenByBase: readonly string[];
}

/**
 * Gives collections one include-scalar reducer per operation the composed registry contributes: the runtime mirror of the contract's emitted aggregate map, which types the reducers as `AggregateIncludeReducers` on the public `Collection` surface. Their names are the registry's, so no class declares them.
 *
 * A name every collection has as a member, or every object, gets no reducer; ORM composition refuses it with `ORM.AGGREGATE_OPERATION_RESERVED`. A member a custom collection class declares, at any depth, keeps its name, and the operation gets no reducer there. A method of the base class that is not reserved, which a later 8.x release may add, is shadowed by the reducer, so an extension that already used the name keeps working; such a member must be a method, because an instance field is the instance's own property and keeps its name.
 */
export class AggregateReducers {
  readonly #options: AggregateReducersOptions;
  /** The reducers that every collection inherits, by operation. */
  readonly #inherited = new Map<string, unknown>();
  readonly #namesByRegistry = new WeakMap<SqlAggregateDescriptorRegistry, ReducerNames>();

  constructor(options: AggregateReducersOptions) {
    this.#options = options;
  }

  /**
   * Gives a new collection its reducers.
   *
   * It inherits them from the base class, because a query constructs several collections, and giving each one reducers of its own costs more than the rest of its construction. All clients share the base class, so a collection also inherits the reducers of operations that only another client has. Outside an `include` callback they throw, as every reducer does there. In one, the query fails with `ORM.AGGREGATE_UNSUPPORTED`.
   *
   * In an `include` callback a collection has its own, which work when they are taken off it, as in `include('posts', ({ count }) => count())`.
   */
  addTo(collection: object, registry: SqlAggregateDescriptorRegistry, inCallback: boolean): void {
    const names = this.#namesOf(registry);
    for (const operation of inCallback ? names.all : names.takenByBase) {
      if (Object.hasOwn(collection, operation)) continue;
      if (this.#declaredByCustomClass(Object.getPrototypeOf(collection), operation)) continue;
      const { reduce } = this.#options;
      const reducer = (field?: string) => reduce(collection, operation, field);
      Object.defineProperty(collection, operation, {
        value: reducer,
        writable: true,
        enumerable: false,
        configurable: true,
      });
    }
  }

  #namesOf(registry: SqlAggregateDescriptorRegistry): ReducerNames {
    let names = this.#namesByRegistry.get(registry);
    if (names === undefined) {
      const all = aggregateOperationNames(registry).filter(
        (operation) => !this.#options.isMember(operation),
      );
      names = { all, takenByBase: all.filter((operation) => !this.#addToBaseClass(operation)) };
      this.#namesByRegistry.set(registry, names);
    }
    return names;
  }

  /** Adds the reducer of this operation to the base class, unless an earlier client did, and tells whether collections now inherit it. They don't when the base class has a method of that name. */
  #addToBaseClass(operation: string): boolean {
    if (this.#inherited.has(operation)) return true;
    const { base, reduce } = this.#options;
    if (Object.hasOwn(base(), operation)) return false;
    // An ordinary method, because mocking tools such as `mock.method` of `node:test` refuse a getter.
    const { reducer } = {
      reducer(this: object | undefined, field?: string) {
        return reduce(this ?? {}, operation, field);
      },
    };
    Object.defineProperty(base(), operation, {
      value: reducer,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    this.#inherited.set(operation, reducer);
    return true;
  }

  /** A mocking tool may leave the inherited reducer on the class when it takes a mock back. That is no declaration. */
  #declaredByCustomClass(classPrototype: object, name: string): boolean {
    const base = this.#options.base();
    for (
      let prototype: unknown = classPrototype;
      typeof prototype === 'object' && prototype !== null && prototype !== base;
      prototype = Object.getPrototypeOf(prototype)
    ) {
      const own = Object.getOwnPropertyDescriptor(prototype, name);
      if (own !== undefined && !(own.value && own.value === this.#inherited.get(name))) return true;
    }
    return false;
  }
}
