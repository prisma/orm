import { CodecImpl } from '@internal/framework-components/codec';
import type { Codec, CodecTrait, SqlCodecCallContext } from './codec-types';

function assertCalledOnCodec(receiver: unknown, method: 'fromWire' | 'toWire'): void {
  if (receiver instanceof SyncCodecImpl) return;
  throw new TypeError(
    `${method}() was called without the codec that it belongs to. Call it on the codec, as in codec.${method}(value, ctx). A function that was taken off its codec, as in \`const { ${method} } = codec\`, or that another object borrowed, can't find it.`,
  );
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
  /** Reads a value the database driver returns into the application value. */
  abstract fromWireSync(wire: TWire | TRead, ctx: SqlCodecCallContext): TInput;
  /** Writes an application value as the value the database driver takes. */
  abstract toWireSync(input: TInput, ctx: SqlCodecCallContext): TWire;

  async fromWire(wire: TWire | TRead, ctx: SqlCodecCallContext): Promise<TInput> {
    assertCalledOnCodec(this, 'fromWire');
    return this.fromWireSync(wire, ctx);
  }

  async toWire(input: TInput, ctx: SqlCodecCallContext): Promise<TWire> {
    assertCalledOnCodec(this, 'toWire');
    return this.toWireSync(input, ctx);
  }
}

/** Whether `fromWireSync` reads what `fromWire` would: not when a subclass or the instance has its own `fromWire`. */
export function readsDirectly(codec: Codec): codec is SyncCodecImpl {
  return codec instanceof SyncCodecImpl && codec.fromWire === SyncCodecImpl.prototype.fromWire;
}

/** Whether `toWireSync` writes what `toWire` would: not when a subclass or the instance has its own `toWire`. */
export function writesDirectly(codec: Codec): codec is SyncCodecImpl {
  return codec instanceof SyncCodecImpl && codec.toWire === SyncCodecImpl.prototype.toWire;
}
