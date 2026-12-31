import { CodecImpl } from '@internal/framework-components/codec';
import type { Codec, CodecTrait, SqlCodecCallContext } from './codec-types';

type Direction = 'fromWire' | 'toWire';

/** For each `fromWire` and `toWire` that `deriveMethods` made, the prototype whose `fromWireSync` or `toWireSync` it calls. */
const prototypeByDerivedMethod = new WeakMap<object, SyncCodecImpl>();

/** Whether the `fromWire` or `toWire` of `codec` is a derived one, and not one that somebody wrote in a subclass. */
function hasDerivedMethod(codec: SyncCodecImpl, direction: Direction): boolean {
  const method = codec[direction];
  return method === SyncCodecImpl.prototype[direction] || prototypeByDerivedMethod.has(method);
}

/** The direct method that a derived one runs for `codec`: that of the class, or what somebody put in its place on this one codec, such as a spy. */
function directMethod<K extends `${Direction}Sync`>(
  prototype: SyncCodecImpl,
  codec: unknown,
  name: K,
): SyncCodecImpl[K] {
  const replacesIt =
    codec instanceof SyncCodecImpl &&
    Object.hasOwn(codec, name) &&
    Object.getPrototypeOf(codec)[name] === prototype[name];
  return replacesIt ? codec[name] : prototype[name];
}

/**
 * Gives a class that has a `fromWireSync` or `toWireSync` of its own the asynchronous method that runs it. The method knows its class and doesn't need `this` to find it. So it converts the same when it is taken off its codec, as in `const { fromWire } = codec`, or borrowed for another one, as in `codec.fromWire.call(other, …)`. A method that a class wrote itself stays.
 */
function deriveMethods(prototype: SyncCodecImpl): void {
  const define = (direction: Direction, derived: (...args: never[]) => Promise<unknown>) => {
    if (!Object.hasOwn(prototype, `${direction}Sync`) || !hasDerivedMethod(prototype, direction))
      return;
    prototypeByDerivedMethod.set(derived, prototype);
    Object.defineProperty(prototype, direction, {
      value: derived,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  };
  define(
    'fromWire',
    async function fromWire(this: SyncCodecImpl, wire: unknown, ctx: SqlCodecCallContext) {
      return directMethod(prototype, this, 'fromWireSync').call(this, wire, ctx);
    },
  );
  define(
    'toWire',
    async function toWire(this: SyncCodecImpl, input: unknown, ctx: SqlCodecCallContext) {
      return directMethod(prototype, this, 'toWireSync').call(this, input, ctx);
    },
  );
}

const prototypesWithDerivedMethods = new WeakSet<object>();

/** Derives the methods of a class and of those that it extends, parents first: `deriveMethods` has to see whether the class inherits a derived method, which it replaces, or one that somebody wrote, which it keeps. */
function deriveMethodsOfClassAndParents(prototype: SyncCodecImpl): void {
  if (prototypesWithDerivedMethods.has(prototype) || prototype === SyncCodecImpl.prototype) return;
  prototypesWithDerivedMethods.add(prototype);
  deriveMethodsOfClassAndParents(Object.getPrototypeOf(prototype));
  deriveMethods(prototype);
}

/**
 * Base class for a SQL codec that never waits. Write `fromWireSync` and `toWireSync`; `fromWire` and `toWire` are derived from them. The runtime then converts a value without a promise, except each element of a list. A codec that has to wait, for example for a key, extends `CodecImpl`.
 *
 * Neither method may return a promise: nothing awaits it, so it would end up in the row or be sent to the driver.
 *
 * `TWire` is what the codec writes. `TRead` is what it reads, when that is more than what it writes.
 *
 * Overriding `fromWire` or `toWire` in a subclass keeps working: the runtime then calls the override for that direction.
 */
export abstract class SyncCodecImpl<
  Id extends string = string,
  TTraits extends readonly CodecTrait[] = readonly CodecTrait[],
  TWire = unknown,
  TInput = unknown,
  TRead = TWire,
> extends CodecImpl<Id, TTraits, TWire, TInput> {
  constructor(...args: ConstructorParameters<typeof CodecImpl>) {
    super(...args);
    deriveMethodsOfClassAndParents(new.target.prototype);
  }

  /** Derives the methods of a class now, and not when its first codec is made. For a class that a package exports, whose methods somebody may take from the prototype before there is a codec. */
  protected static deriveAsyncMethods(codecClass: { readonly prototype: SyncCodecImpl }): void {
    deriveMethodsOfClassAndParents(codecClass.prototype);
  }

  /** Reads a value the database driver returns into the application value. */
  abstract fromWireSync(wire: TWire | TRead, ctx: SqlCodecCallContext): TInput;
  /** Writes an application value as the value the database driver takes. */
  abstract toWireSync(input: TInput, ctx: SqlCodecCallContext): TWire;

  async fromWire(wire: TWire | TRead, ctx: SqlCodecCallContext): Promise<TInput> {
    return this.fromWireSync(wire, ctx);
  }

  async toWire(input: TInput, ctx: SqlCodecCallContext): Promise<TWire> {
    return this.toWireSync(input, ctx);
  }
}

/** Whether `fromWireSync` reads what `fromWire` would: not when a subclass or the instance has its own `fromWire`. */
export function readsDirectly(codec: Codec): codec is SyncCodecImpl {
  if (!(codec instanceof SyncCodecImpl)) return false;
  const { fromWire } = codec;
  return (
    fromWire === SyncCodecImpl.prototype.fromWire ||
    prototypeByDerivedMethod.get(fromWire)?.fromWireSync === codec.fromWireSync
  );
}

/** Whether `toWireSync` writes what `toWire` would: not when a subclass or the instance has its own `toWire`. */
export function writesDirectly(codec: Codec): codec is SyncCodecImpl {
  if (!(codec instanceof SyncCodecImpl)) return false;
  const { toWire } = codec;
  return (
    toWire === SyncCodecImpl.prototype.toWire ||
    prototypeByDerivedMethod.get(toWire)?.toWireSync === codec.toWireSync
  );
}
