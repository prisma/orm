import { CodecImpl } from '@internal/framework-components/codec';
import type { Codec, CodecTrait, SqlCodecCallContext } from './codec-types';

type Direction = 'fromWire' | 'toWire';

/** For each `fromWire` and `toWire` that `deriveMethods` made, the prototype whose `fromWireSync` or `toWireSync` it calls. */
const prototypeByDerivedMethod = new WeakMap<object, SyncCodecImpl>();

/** The classes for which `deriveMethods` made a method, by their prototypes. It counts what we made and not what stands there now, which may be a wrapper or a mock. */
const derivedFor: Readonly<Record<Direction, WeakSet<object>>> = {
  fromWire: new WeakSet(),
  toWire: new WeakSet(),
};

/** Whether a class has a method of its own. On a class for which we have made none yet, the inherited method, or one that we made for a class above, counts as none: a mocking tool can leave it there when it takes back the mock of an inherited method. Once we have made one, whatever stands there counts, such as a stub that is also on the class above. */
function hasOwnMethod(prototype: SyncCodecImpl, direction: Direction): boolean {
  if (!Object.hasOwn(prototype, direction)) return false;
  if (derivedFor[direction].has(prototype)) return true;
  const method = prototype[direction];
  if (method === SyncCodecImpl.prototype[direction]) return false;
  if (method === Object.getPrototypeOf(prototype)[direction]) return false;
  const madeFor = prototypeByDerivedMethod.get(method);
  return madeFor === undefined || !Object.prototype.isPrototypeOf.call(madeFor, prototype);
}

/** Whether a class with a direct method of its own lacks the asynchronous one. A method that a class above wrote itself is an override, and stays in force. */
function needsMethod(prototype: SyncCodecImpl, direction: Direction): boolean {
  if (!Object.hasOwn(prototype, `${direction}Sync`) || hasOwnMethod(prototype, direction)) {
    return false;
  }
  let above: SyncCodecImpl = Object.getPrototypeOf(prototype);
  while (above !== SyncCodecImpl.prototype && !hasOwnMethod(above, direction)) {
    above = Object.getPrototypeOf(above);
  }
  return above === SyncCodecImpl.prototype || derivedFor[direction].has(above);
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
    prototypeByDerivedMethod.set(derived, prototype);
    derivedFor[direction].add(prototype);
    Object.defineProperty(prototype, direction, {
      value: derived,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  };
  if (needsMethod(prototype, 'fromWire')) {
    define(
      'fromWire',
      async function fromWire(this: SyncCodecImpl, wire: unknown, ctx: SqlCodecCallContext) {
        return directMethod(prototype, this, 'fromWireSync').call(this, wire, ctx);
      },
    );
  }
  if (needsMethod(prototype, 'toWire')) {
    define(
      'toWire',
      async function toWire(this: SyncCodecImpl, input: unknown, ctx: SqlCodecCallContext) {
        return directMethod(prototype, this, 'toWireSync').call(this, input, ctx);
      },
    );
  }
}

/** Derives the methods of a class and of those that it extends, parents first, because what a class needs depends on them. Every new codec asks again, because a mock may have hidden or removed a method. */
function deriveMethodsOfClassAndParents(prototype: SyncCodecImpl): void {
  if (prototype === SyncCodecImpl.prototype) return;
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
 *
 * A class gets its `fromWire` and `toWire` when its first codec is made. If code wraps one of them before that on a class that extends another codec, the wrapper calls the conversion of the class above. To rule that out, make one codec when your module loads.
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

/** Derives the methods of a class now, and not when its first codec is made. For the classes of release 8.0, whose prototypes always had `fromWire` and `toWire`. */
export function deriveAsyncMethods(codecClass: { readonly prototype: SyncCodecImpl }): void {
  deriveMethodsOfClassAndParents(codecClass.prototype);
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
