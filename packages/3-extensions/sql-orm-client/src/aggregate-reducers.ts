import type { SqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import { aggregateOperationNames } from './aggregate-operations';

export interface AggregateReducersOptions {
  /** The prototype of the class every collection class extends. */
  readonly base: () => object;
  /** Whether every collection has a member of this name, which no operation can take. */
  readonly isMember: (operation: string) => boolean;
  readonly reduce: (collection: object, operation: string, field: string | undefined) => unknown;
}

type NewTarget = () => void;

/**
 * Gives collections one include-scalar reducer per operation the composed registry contributes: the runtime mirror of the contract's emitted aggregate map, which types the reducers as `AggregateIncludeReducers` on the public `Collection` surface. Their names are the registry's, so no class declares them.
 *
 * A name every collection has as a member, or every object, gets no reducer; ORM composition refuses it with `ORM.AGGREGATE_OPERATION_RESERVED`. A member a custom collection class declares, at any depth, keeps its name, and the operation gets no reducer there. A method of the base class that is not reserved, which a later 8.x release may add, is shadowed by the reducer, so an extension that already used the name keeps working; such a member must be a method, because an instance field is the instance's own property and keeps its name.
 */
export class AggregateReducers {
  readonly #options: AggregateReducersOptions;
  readonly #prototypes = new WeakMap<SqlAggregateDescriptorRegistry, WeakMap<object, object>>();
  readonly #targets = new WeakMap<object, NewTarget>();

  constructor(options: AggregateReducersOptions) {
    this.#options = options;
  }

  /**
   * The prototype of the collections of one class and client: it inherits from the prototype of their class and has the reducers. It is made once, because a query constructs several collections, and giving each one reducers of its own costs more than the rest of its construction.
   */
  prototypeFor(classPrototype: object, registry: SqlAggregateDescriptorRegistry): object {
    let byClass = this.#prototypes.get(registry);
    if (byClass === undefined) {
      byClass = new WeakMap();
      this.#prototypes.set(registry, byClass);
    }
    let prototype = byClass.get(classPrototype);
    if (prototype === undefined) {
      prototype = this.#createPrototype(classPrototype, registry);
      byClass.set(classPrototype, prototype);
    }
    return prototype;
  }

  /** What `Reflect.construct` takes as `new.target`, so that an object has `prototype` from the start and needs no `Object.setPrototypeOf`. `undefined` for a prototype that {@link prototypeFor} didn't make. */
  newTargetFor(prototype: object): NewTarget | undefined {
    return this.#targets.get(prototype);
  }

  #createPrototype(classPrototype: object, registry: SqlAggregateDescriptorRegistry): object {
    const { isMember, reduce } = this.#options;
    const prototype: object = Object.create(classPrototype);
    for (const operation of aggregateOperationNames(registry)) {
      if (isMember(operation) || this.#declaredByCustomClass(classPrototype, operation)) continue;
      Object.defineProperty(prototype, operation, {
        // A getter and not a method, so that a reducer works when it is taken off its collection, as in `include('posts', ({ count }) => count())`.
        // biome-ignore lint/plugin/no-per-call-hidden-class: made once per collection class and client
        get(this: object) {
          return (field?: string) => reduce(this, operation, field);
        },
        // biome-ignore lint/plugin/no-per-call-hidden-class: made once per collection class and client
        set(this: object, value: unknown) {
          Object.defineProperty(this, operation, {
            value,
            writable: true,
            enumerable: false,
            configurable: true,
          });
        },
        enumerable: false,
        configurable: true,
      });
    }
    function target() {}
    target.prototype = prototype;
    this.#targets.set(prototype, target);
    return prototype;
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
