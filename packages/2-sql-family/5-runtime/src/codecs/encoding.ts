import type { CodecRef } from '@internal/framework-components/codec';
import {
  checkAborted,
  raceAgainstAbort,
  runtimeError,
} from '@internal/framework-components/runtime';
import {
  type AnyQueryAst,
  type Codec,
  type ContractCodecRegistry,
  collectOrderedParamRefs,
  type SqlCodecCallContext,
  type SyncCodecImpl,
} from '@internal/sql-relational-core/ast';
import { writesDirectly } from '@internal/sql-relational-core/family-wiring';
import type { SqlExecutionPlan } from '@internal/sql-relational-core/plan';
import { isInvariantError } from '@internal/utils/invariant-error';
import { isThenable } from '@internal/utils/promise';
import { isStructuredError } from '@internal/utils/structured-error';
import { handleRejections } from './handle-rejections';

export interface ParamMetadata {
  readonly codec: CodecRef | undefined;
  readonly name: string | undefined;
}

const NO_METADATA: ParamMetadata = Object.freeze({
  codec: undefined,
  name: undefined,
});

// Indexed by the deduped slot order of `collectOrderedParamRefs`, which the
// SQL adapters' lowered params follow.
export function deriveParamMetadata(ast: AnyQueryAst): readonly ParamMetadata[] {
  return collectOrderedParamRefs(ast).map((ref): ParamMetadata => {
    return { codec: ref.codec, name: ref.name };
  });
}

function resolveParamCodec(
  metadata: ParamMetadata,
  contractCodecs: ContractCodecRegistry | undefined,
): Codec | undefined {
  if (metadata.codec && contractCodecs) {
    return contractCodecs.forCodecRef(metadata.codec);
  }
  return undefined;
}

export function resolveParamCodecs(
  metadata: readonly ParamMetadata[],
  contractCodecs: ContractCodecRegistry | undefined,
): readonly (Codec | undefined)[] {
  return metadata.map((param) => resolveParamCodec(param, contractCodecs));
}

function paramLabel(metadata: ParamMetadata, paramIndex: number): string {
  return metadata.name ?? `param[${paramIndex}]`;
}

function wrapEncodeFailure(
  error: unknown,
  metadata: ParamMetadata,
  paramIndex: number,
  codecId: string,
): never {
  if (isInvariantError(error)) throw error;
  const label = paramLabel(metadata, paramIndex);
  const message = error instanceof Error ? error.message : String(error);
  const wrapped = runtimeError(
    'RUNTIME.ENCODE_FAILED',
    `Failed to encode parameter ${label} with codec '${codecId}': ${message}`,
    { label, codec: codecId, paramIndex },
  );
  wrapped.cause = error;
  throw wrapped;
}

/**
 * Structured envelopes (any dotted `code`, per `isStructuredError`) thrown by a codec are stable by construction and pass through unchanged, which covers the runtime's own envelopes and an extension's; every other failure is wrapped in `RUNTIME.ENCODE_FAILED`. Symmetric with the decode side.
 */
function encodeFailure(
  error: unknown,
  metadata: ParamMetadata,
  paramIndex: number,
  codec: Codec,
): never {
  if (isStructuredError(error)) throw error;
  wrapEncodeFailure(error, metadata, paramIndex, codec.id);
}

async function encodeList(
  value: unknown,
  metadata: ParamMetadata,
  paramIndex: number,
  codec: Codec,
  ctx: SqlCodecCallContext,
): Promise<unknown> {
  if (!Array.isArray(value)) {
    wrapEncodeFailure(
      new TypeError(`expected an array for many-typed parameter, got ${typeof value}`),
      metadata,
      paramIndex,
      codec.id,
    );
  }
  const encoded: unknown[] = [];
  for (const element of value) {
    encoded.push(
      element === null || element === undefined
        ? null
        : await encodeWaiting(element, metadata, paramIndex, codec, ctx),
    );
  }
  return encoded;
}

function encodeDirectly(
  value: unknown,
  metadata: ParamMetadata,
  paramIndex: number,
  codec: SyncCodecImpl,
  ctx: SqlCodecCallContext,
): unknown {
  try {
    return codec.toWireSync(value, ctx);
  } catch (error) {
    encodeFailure(error, metadata, paramIndex, codec);
  }
}

async function encodeWaiting(
  value: unknown,
  metadata: ParamMetadata,
  paramIndex: number,
  codec: Codec,
  ctx: SqlCodecCallContext,
): Promise<unknown> {
  try {
    return await codec.toWire(value, ctx);
  } catch (error) {
    encodeFailure(error, metadata, paramIndex, codec);
  }
}

/**
 * Encodes the parameters of one statement. Every value that needs no waiting is written first, without a promise; the parameters whose codec waits, and list parameters, are started after it and run concurrently. In the other order, a direct codec that throws would leave a promise behind that nobody handles. A value that is itself a promise is started with them: its codec's `toWire` gets the promise, and awaiting the result resolves it when the codec returns what it is given. A codec's failure is wrapped in `RUNTIME.ENCODE_FAILED` with `{ label, codec, paramIndex }`.
 *
 * Codecs receive `ctx` as it is, without a `column`: encode-time column context is the middleware's domain. When `ctx.signal` is provided:
 *
 * - **Already aborted at entry** rejects with `RUNTIME.ABORTED` (`{ phase: 'encode' }`) before any codec is called.
 * - **An abort while a codec waits** rejects with `RUNTIME.ABORTED` promptly even if the codec ignores the signal; it then finishes in the background (cooperative cancellation, see ADR 204).
 */
export async function encodeParams(
  plan: SqlExecutionPlan,
  ctx: SqlCodecCallContext,
  contractCodecs?: ContractCodecRegistry,
): Promise<readonly unknown[]> {
  return encodeParamsWithMetadata(plan.params, deriveParamMetadata(plan.ast), ctx, contractCodecs);
}

interface WaitingParam {
  readonly index: number;
  readonly start: () => Promise<unknown>;
}

/** Encodes what needs no waiting, and lists the parameters that do, without starting them. */
function encodeWithoutWaiting(
  values: readonly unknown[],
  metadata: readonly ParamMetadata[],
  ctx: SqlCodecCallContext,
  contractCodecs: ContractCodecRegistry | undefined,
  resolvedCodecs?: readonly (Codec | undefined)[],
): { readonly encoded: unknown[]; readonly waiting: WaitingParam[] | undefined } {
  const encoded: unknown[] = new Array(values.length);
  let waiting: WaitingParam[] | undefined;
  for (let index = 0; index < values.length; index++) {
    const value = values[index] ?? null;
    const param = metadata[index] ?? NO_METADATA;
    const codec =
      value === null
        ? undefined
        : resolvedCodecs !== undefined
          ? resolvedCodecs[index]
          : resolveParamCodec(param, contractCodecs);
    let start: WaitingParam['start'];
    if (!codec) {
      if (!isThenable(value)) {
        encoded[index] = value;
        continue;
      }
      start = async () => value;
    } else if (param.codec?.many) {
      start = () => encodeList(value, param, index, codec, ctx);
    } else if (writesDirectly(codec) && !isThenable(value)) {
      encoded[index] = encodeDirectly(value, param, index, codec, ctx);
      continue;
    } else {
      start = () => encodeWaiting(value, param, index, codec, ctx);
    }
    encoded[index] = null;
    waiting ??= [];
    waiting.push({ index, start });
  }
  checkAborted(ctx, 'encode');
  return { encoded, waiting };
}

async function finishWaitingParams(
  encoded: unknown[],
  waiting: readonly WaitingParam[],
  signal: AbortSignal | undefined,
): Promise<readonly unknown[]> {
  const work = Promise.all(waiting.map(({ start }) => start()));
  const settled = await raceAgainstAbort(work, signal, 'encode');
  waiting.forEach(({ index }, position) => {
    encoded[index] = settled[position];
  });
  return Object.freeze(encoded);
}

const EMPTY_ENCODED_PARAMS: readonly unknown[] = Object.freeze([]);

export function encodeParamsMaybeAsync(
  values: readonly unknown[],
  metadata: readonly ParamMetadata[],
  ctx: SqlCodecCallContext,
  contractCodecs?: ContractCodecRegistry,
  resolvedCodecs?: readonly (Codec | undefined)[],
): readonly unknown[] | Promise<readonly unknown[]> {
  checkAborted(ctx, 'encode');

  if (values.length === 0) {
    return EMPTY_ENCODED_PARAMS;
  }

  let direct: ReturnType<typeof encodeWithoutWaiting>;
  try {
    direct = encodeWithoutWaiting(values, metadata, ctx, contractCodecs, resolvedCodecs);
  } catch (error) {
    handleRejections(values.flat());
    throw error;
  }

  const { encoded, waiting } = direct;
  if (waiting !== undefined) {
    return finishWaitingParams(encoded, waiting, ctx.signal);
  }
  return Object.freeze(encoded);
}

export async function encodeParamsWithMetadata(
  values: readonly unknown[],
  metadata: readonly ParamMetadata[],
  ctx: SqlCodecCallContext,
  contractCodecs?: ContractCodecRegistry,
  resolvedCodecs?: readonly (Codec | undefined)[],
): Promise<readonly unknown[]> {
  return encodeParamsMaybeAsync(values, metadata, ctx, contractCodecs, resolvedCodecs);
}
