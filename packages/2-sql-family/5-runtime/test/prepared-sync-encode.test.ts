import type { ContractCodecRegistry } from '@internal/sql-relational-core/ast';
import { isThenable } from '@internal/utils/promise';
import { describe, expect, it, vi } from 'vitest';
import {
  encodeParamsMaybeAsync,
  type ParamMetadata,
  resolveParamCodecs,
} from '../src/codecs/encoding';
import { defineTestCodec, directTestCodec } from './test-codec';

describe('encodeParamsMaybeAsync', () => {
  it('returns synchronously when all codecs are direct and reuses pre-resolved codecs', () => {
    const codec = directTestCodec('test/int@1', {
      toWire: (v: unknown) => v,
      fromWire: (v: unknown) => v,
    });
    const forCodecRef = vi.fn(() => codec);
    const registry = { forCodecRef } as unknown as ContractCodecRegistry;
    const metadata: readonly ParamMetadata[] = [
      { codec: { codecId: 'test/int@1' }, name: 'id' },
      { codec: { codecId: 'test/int@1' }, name: 'limit' },
    ];
    const resolved = resolveParamCodecs(metadata, registry);

    expect(forCodecRef).toHaveBeenCalledTimes(2);
    forCodecRef.mockClear();

    const encoded = encodeParamsMaybeAsync([42, 10], metadata, {}, registry, resolved);

    expect(isThenable(encoded)).toBe(false);
    expect(encoded).toEqual([42, 10]);
    expect(Object.isFrozen(encoded)).toBe(true);
    expect(forCodecRef).not.toHaveBeenCalled();
  });

  it('returns a promise when any codec is async', async () => {
    const codec = defineTestCodec({
      typeId: 'test/async-int@1',
      toWire: async (v: unknown) => Number(v) * 2,
      fromWire: async (v: unknown) => v,
      toDataTypeValue: (v: unknown) => Number(v),
      fromDataTypeValue: (v: unknown) => v,
    });
    const registry = { forCodecRef: () => codec } as unknown as ContractCodecRegistry;
    const metadata: readonly ParamMetadata[] = [
      { codec: { codecId: 'test/async-int@1' }, name: 'id' },
    ];
    const resolved = resolveParamCodecs(metadata, registry);

    const encoded = encodeParamsMaybeAsync([21], metadata, {}, registry, resolved);

    expect(isThenable(encoded)).toBe(true);
    expect(await encoded).toEqual([42]);
  });
});
