import { blindCast } from '@internal/utils/casts';
import type { Codec } from './codec';
import type { AnyCodecDescriptor } from './codec-descriptor';
import type { CodecInstanceContext, CodecLookupWithDescriptors, CodecRef } from './codec-types';
import { runtimeError } from './runtime-error';

export const CONTRACT_CODEC_DESCRIPTOR_MISSING = 'CONTRACT.CODEC_DESCRIPTOR_MISSING' as const;

/**
 * Look up a descriptor for `ref.codecId` using `descriptorFor`; throw
 * `code` if none is found. Each plane names its own error path: the control
 * plane resolves contract-stack descriptors (`CONTRACT.*`), the execution
 * plane resolves at query time (`RUNTIME.*`).
 */
export function resolveCodecDescriptorOrThrow(
  descriptorFor: (codecId: string) => AnyCodecDescriptor | undefined,
  ref: CodecRef,
  code: 'CONTRACT.CODEC_DESCRIPTOR_MISSING' | 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
): AnyCodecDescriptor {
  return descriptorFor(ref.codecId) ?? codecDescriptorMissing(ref, code);
}

/** Throws the error for a codec reference no descriptor has, under the plane's `code`. */
export function codecDescriptorMissing(
  ref: CodecRef,
  code: 'CONTRACT.CODEC_DESCRIPTOR_MISSING' | 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
): never {
  throw runtimeError(code, `No codec descriptor registered for codecId '${ref.codecId}'.`, {
    codecId: ref.codecId,
  });
}

function isAbsentOrEmpty(typeParams: CodecRef['typeParams']): boolean {
  return (
    typeParams === undefined ||
    (typeof typeParams === 'object' &&
      typeParams !== null &&
      !Array.isArray(typeParams) &&
      Object.keys(typeParams).length === 0)
  );
}

/**
 * Copies the parameters, because a codec's schema or factory may write to them, for example to fill in a default, while those of `ref` can be frozen and shared by every query. This runs in each query that includes a column with codec parameters, so flat parameters are copied with a spread, which costs much less than `structuredClone`.
 */
function writableCopy(params: CodecRef['typeParams']): CodecRef['typeParams'] {
  if (typeof params !== 'object' || params === null) return params;
  const isFlatRecord =
    !Array.isArray(params) && Object.values(params).every((value) => typeof value !== 'object');
  return isFlatRecord ? { ...params } : structuredClone(params);
}

/**
 * Validates `ref.typeParams` against `descriptor.paramsSchema`. The schema gets a copy, so what it writes to its input doesn't reach `ref`.
 *
 * A codec without a `paramsSchema` takes no params: it accepts absent or empty
 * `typeParams` (a bare native-type alias carries `{}`) and rejects anything else.
 * A parameterized codec whose ref omits `typeParams` validates `{}` (mirrors
 * `ast-codec-resolver.ts` semantics). Throws `RUNTIME.TYPE_PARAMS_INVALID` when
 * params are given to a codec without params, or when the validator returns a
 * `Promise` or reports issues.
 */
export function validateCodecTypeParams(descriptor: AnyCodecDescriptor, ref: CodecRef): unknown {
  const schema = descriptor.paramsSchema;
  if (schema === undefined) {
    if (!isAbsentOrEmpty(ref.typeParams)) {
      throw runtimeError(
        'RUNTIME.TYPE_PARAMS_INVALID',
        `Invalid typeParams for codec '${ref.codecId}': unexpected typeParams for non-parameterized codec`,
        { codecId: ref.codecId, typeParams: ref.typeParams },
      );
    }
    return undefined;
  }

  const result = blindCast<
    { value: unknown } | { issues: ReadonlyArray<{ message: string }> } | Promise<unknown>,
    'Standard Schema validate returns unknown; the spec guarantees this union shape'
  >(schema['~standard'].validate(writableCopy(ref.typeParams) ?? {}));

  if (result instanceof Promise) {
    throw runtimeError(
      'RUNTIME.TYPE_PARAMS_INVALID',
      `paramsSchema for codec '${ref.codecId}' returned a Promise; runtime validation requires a synchronous Standard Schema validator.`,
      { codecId: ref.codecId, typeParams: ref.typeParams },
    );
  }

  if ('issues' in result && result.issues) {
    const messages = result.issues.map((issue) => issue.message).join('; ');
    throw runtimeError(
      'RUNTIME.TYPE_PARAMS_INVALID',
      `Invalid typeParams for codec '${ref.codecId}': ${messages}`,
      { codecId: ref.codecId, typeParams: ref.typeParams },
    );
  }

  return blindCast<{ value: unknown }, 'issues guard above rules out the issues branch'>(result)
    .value;
}

/**
 * Resolves a `Codec` instance: validates `ref.typeParams` via
 * {@link validateCodecTypeParams} then calls `descriptor.factory(validated)(ctx)`
 * as a method on `descriptor`, preserving `this` for factories that build
 * their returned codec from the descriptor instance (e.g. `new XCodec(this)`).
 */
export function materializeCodec(
  descriptor: AnyCodecDescriptor,
  ref: CodecRef,
  ctx: CodecInstanceContext,
): Codec {
  const validated = validateCodecTypeParams(descriptor, ref);
  return descriptor.factory(validated)(ctx);
}

/**
 * Builds the codec a codec reference names with the reference's type parameters, so a parameterized codec checks values against them. `undefined` when no descriptor has the id.
 */
export function codecForRef(
  lookup: Pick<CodecLookupWithDescriptors, 'descriptorFor'>,
  ref: CodecRef,
): Codec | undefined {
  const descriptor = lookup.descriptorFor(ref.codecId);
  return descriptor === undefined
    ? undefined
    : materializeCodec(descriptor, ref, { name: ref.codecId });
}
