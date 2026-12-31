import { CodecImpl } from '@internal/framework-components/codec';
import type { Codec, CodecTrait, SqlCodecCallContext } from './codec-types';

type Direction = 'fromWire' | 'toWire';

/** The prototype of the class whose direct method each derived `fromWire` and `toWire` runs. */
const classOfDerived = new WeakMap<object, SyncCodecImpl>();

/** Whether nobody wrote the asynchronous method that `codec` has in this direction. */
function isDerived(codec: SyncCodecImpl, direction: Direction): boolean {
  const method = codec[direction];
  return method === SyncCodecImpl.prototype[direction] || classOfDerived.has(method);
}

/**
 * Gives a class that has a `fromWireSync` or `toWireSync` of its own the asynchronous method that runs it. The method knows its class and doesn't look at `this` to find it. So it converts the same when it is taken off its codec, as in `const { fromWire } = codec`, or borrowed for another one, as in `codec.fromWire.call(other, …)`. A method that a class wrote itself stays.
 */
function deriveMethods(prototype: SyncCodecImpl): void {
  const define = (direction: Direction, derived: (...args: never[]) => Promise<unknown>) => {
    if (!Object.hasOwn(prototype, `${direction}Sync`) || !isDerived(prototype, direction)) return;
    classOfDerived.set(derived, prototype);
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
      return prototype.fromWireSync.call(this, wire, ctx);
    },
  );
  define(
    'toWire',
    async function toWire(this: SyncCodecImpl, input: unknown, ctx: SqlCodecCallContext) {
      return prototype.toWireSync.call(this, input, ctx);
    },
  );
}

const preparedClasses = new WeakSet<object>();

/** Derives the methods of a class and of those that it extends, from the top down, because a class inherits a method that somebody wrote above it. */
function prepareClass(prototype: SyncCodecImpl): void {
  if (preparedClasses.has(prototype) || prototype === SyncCodecImpl.prototype) return;
  preparedClasses.add(prototype);
  prepareClass(Object.getPrototypeOf(prototype));
  deriveMethods(prototype);
}

/** Whether the asynchronous method of `codec` would run the direct method that `codec` has. */
function runsDirect(codec: Codec, direction: Direction): boolean {
  if (!(codec instanceof SyncCodecImpl)) return false;
  const method = codec[direction];
  if (method === SyncCodecImpl.prototype[direction]) return true;
  const direct = `${direction}Sync` as const;
  return classOfDerived.get(method)?.[direct] === codec[direct];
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
    prepareClass(new.target.prototype);
  }

  /** Derives the methods of a class now, and not when its first codec is made. For a class that a package exports, whose methods somebody may take from the prototype before there is a codec. */
  protected static prepare(codecClass: { readonly prototype: SyncCodecImpl }): void {
    prepareClass(codecClass.prototype);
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
  return runsDirect(codec, 'fromWire');
}

/** Whether `toWireSync` writes what `toWire` would: not when a subclass or the instance has its own `toWire`. */
export function writesDirectly(codec: Codec): codec is SyncCodecImpl {
  return runsDirect(codec, 'toWire');
}
