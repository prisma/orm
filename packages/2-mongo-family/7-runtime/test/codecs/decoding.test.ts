import { type DataTypeValue, dataType, readJsonString } from '@internal/framework-components/codec';
import { isRuntimeError } from '@internal/framework-components/runtime';
import { type MongoCodecRegistry, mongoCodec, newMongoCodecRegistry } from '@internal/mongo-codec';
import type { MongoFieldShape, MongoResultShape } from '@internal/mongo-query-ast/execution';
import { InvariantError } from '@internal/utils/invariant-error';
import { structuredError } from '@internal/utils/structured-error';
import { ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { decodeMongoRow } from '../../src/codecs/decoding';

const textType = dataType('test/text', { read: (json) => readJsonString('test/text', json) });

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
} {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function cyclic(): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  value['self'] = value;
  return value;
}

function registryWithDefaults(): MongoCodecRegistry {
  const registry = newMongoCodecRegistry();
  registry.register(
    mongoCodec({
      typeId: 'mongo/string@1',
      toWire: (v: string) => v,
      fromWire: (w: string) => w,
      dataType: textType,
      fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
    }),
  );
  registry.register(
    mongoCodec({
      typeId: 'mongo/objectId@1',
      toWire: (v: string) => new ObjectId(v),
      fromWire: (w: { toHexString: () => string }) => w.toHexString(),
      dataType: textType,
      fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
    }),
  );
  return registry;
}

describe('decodeMongoRow', () => {
  it('decodes top-level scalar fields by codecId', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        _id: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
        name: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      },
    };
    const row = {
      _id: { toHexString: () => 'abc123' },
      name: 'Ada',
    };
    const out = await decodeMongoRow(row, shape, registry, 'users');
    expect(out).toEqual({ _id: 'abc123', name: 'Ada' });
  });

  it('selects the variant shape by discriminator value and decodes its fields', async () => {
    const registry = registryWithDefaults();
    const base = {
      type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    } as const;
    const shape: MongoResultShape = {
      kind: 'document',
      fields: base,
      variants: {
        discriminatorField: 'type',
        byValue: {
          bug: {
            ...base,
            ownerId: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
          },
          feature: { ...base },
        },
      },
    };
    const owner = new ObjectId('65f0000000000000000000b1');
    const out = await decodeMongoRow(
      { type: 'bug', title: 'Crash', ownerId: owner, extra: 'kept' },
      shape,
      registry,
      'tasks',
    );
    expect(out).toEqual({
      type: 'bug',
      title: 'Crash',
      ownerId: owner.toHexString(),
      extra: 'kept',
    });
  });

  it('selects the variant shape for a "__proto__" discriminator value', async () => {
    const registry = registryWithDefaults();
    const base = {
      type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    } as const;
    const shape: MongoResultShape = {
      kind: 'document',
      fields: base,
      variants: {
        discriminatorField: 'type',
        byValue: {
          ['__proto__']: {
            ...base,
            ownerId: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
          },
        },
      },
    };
    const owner = new ObjectId('65f0000000000000000000b4');
    const out = await decodeMongoRow(
      { type: '__proto__', title: 'Proto', ownerId: owner },
      shape,
      registry,
      'tasks',
    );
    expect(out).toEqual({ type: '__proto__', title: 'Proto', ownerId: owner.toHexString() });
  });

  it('falls back to the base shape for an unknown discriminator value', async () => {
    const registry = registryWithDefaults();
    const base = {
      type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    } as const;
    const shape: MongoResultShape = {
      kind: 'document',
      fields: base,
      variants: {
        discriminatorField: 'type',
        byValue: {
          bug: {
            ...base,
            ownerId: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
          },
        },
      },
    };
    const owner = new ObjectId('65f0000000000000000000b2');
    const out = (await decodeMongoRow(
      { type: 'task', title: 'Other', ownerId: owner },
      shape,
      registry,
      'tasks',
    )) as Record<string, unknown>;
    expect(out).toEqual({ type: 'task', title: 'Other', ownerId: owner });
    expect(out['ownerId']).toBe(owner);
  });

  it('selects the variant shape of a nested document field', async () => {
    const registry = registryWithDefaults();
    const base = {
      type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    } as const;
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        related: {
          kind: 'document',
          nullable: false,
          fields: base,
          variants: {
            discriminatorField: 'type',
            byValue: {
              bug: {
                ...base,
                ownerId: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
              },
            },
          },
        },
      },
    };
    const owner = new ObjectId('65f0000000000000000000b3');
    const out = (await decodeMongoRow(
      { related: { type: 'bug', ownerId: owner } },
      shape,
      registry,
      'tasks',
    )) as { related: Record<string, unknown> };
    expect(out.related['ownerId']).toBe(owner.toHexString());
  });

  it('short-circuits null and undefined without calling decode', async () => {
    const registry = registryWithDefaults();
    const decodeSpy = vi.fn((w: string) => w);
    registry.register(
      mongoCodec({
        typeId: 'test/spy@1',
        toWire: (v: string) => v,
        fromWire: decodeSpy,
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        a: { kind: 'leaf', codecId: 'test/spy@1', nullable: true },
        b: { kind: 'leaf', codecId: 'test/spy@1', nullable: true },
      },
    };
    const row = { a: null, b: undefined };
    const out = await decodeMongoRow(row, shape, registry, 'c');
    expect(out).toStrictEqual({ a: null, b: null });
    expect(decodeSpy).not.toHaveBeenCalled();
  });

  it('reads a nullable field the stored document leaves out as null, at any depth', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        name: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true },
        tags: {
          kind: 'array',
          nullable: true,
          element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
        },
        address: {
          kind: 'document',
          nullable: true,
          fields: { city: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true } },
        },
        home: {
          kind: 'document',
          nullable: false,
          fields: { city: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true } },
        },
        title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      },
    };
    const out = await decodeMongoRow({ home: {} }, shape, registry, 'c');
    expect(out).toStrictEqual({
      name: null,
      tags: null,
      address: null,
      home: { city: null },
      title: undefined,
    });
  });

  it('decodes array elements in lockstep with element shape', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        tags: {
          kind: 'array',
          nullable: false,
          element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
        },
      },
    };
    const row = { tags: ['a', 'b'] };
    const out = await decodeMongoRow(row, shape, registry, 'c');
    expect(out).toEqual({ tags: ['a', 'b'] });
  });

  it('bypasses the element codec for null array elements', async () => {
    const decodeSpy = vi.fn(async (wire: string) => wire.toUpperCase());
    const registry = registryWithDefaults();
    registry.register(
      mongoCodec({
        typeId: 'test/nullable-array@1',
        toWire: (value: string) => value,
        fromWire: decodeSpy,
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value.toUpperCase(),
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        tags: {
          kind: 'array',
          nullable: false,
          element: { kind: 'leaf', codecId: 'test/nullable-array@1', nullable: true },
        },
      },
    };
    expect(await decodeMongoRow({ tags: ['a', null, 'b'] }, shape, registry, 'c')).toEqual({
      tags: ['A', null, 'B'],
    });
    expect(decodeSpy).toHaveBeenCalledTimes(2);
  });

  it('recurses into document fields with dot-joined paths on failure context', async () => {
    const registry = registryWithDefaults();
    const inner: MongoFieldShape = {
      kind: 'document',
      nullable: false,
      fields: {
        city: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      },
    };
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        address: inner,
      },
    };
    const row = { address: { city: 'Paris' } };
    const out = await decodeMongoRow(row, shape, registry, 'c');
    expect(out).toEqual({ address: { city: 'Paris' } });
  });

  it('uses numeric indices in paths for arrays', async () => {
    const registry = registryWithDefaults();
    registry.register(
      mongoCodec({
        typeId: 'throws-on-b@1',
        toWire: (v: string) => v,
        fromWire: (w: string) => {
          if (w === 'bad') throw new Error('boom');
          return w;
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shapeThrow: MongoResultShape = {
      kind: 'document',
      fields: {
        tags: {
          kind: 'array',
          nullable: false,
          element: { kind: 'leaf', codecId: 'throws-on-b@1', nullable: false },
        },
      },
    };
    await expect(
      decodeMongoRow({ tags: ['ok', 'bad'] }, shapeThrow, registry, 'col'),
    ).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      details: expect.objectContaining({ path: 'tags.1', collection: 'col' }),
    });
  });

  it('top-level non-object rows pass through unchanged', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = { kind: 'document', fields: {} };
    expect(await decodeMongoRow(null, shape, registry, 'c')).toBe(null);
    expect(await decodeMongoRow('not-an-object', shape, registry, 'c')).toBe('not-an-object');
    expect(await decodeMongoRow(42, shape, registry, 'c')).toBe(42);
  });

  it('top-level kind unknown short-circuits the entire row', async () => {
    const registry = registryWithDefaults();
    const sentinel = { anything: true };
    const out = await decodeMongoRow(sentinel, { kind: 'unknown' }, registry, 'c');
    expect(out).toBe(sentinel);
  });

  it('document field whose driver value is not an object is yielded as-is', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        addr: {
          kind: 'document',
          nullable: false,
          fields: {
            city: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
          },
        },
      },
    };
    // A driver row where `addr` came back as an array (e.g. an unexpanded `$lookup` pre-`$unwind`) is yielded verbatim rather than walked into.
    const arrayRow = { addr: [{ city: 'X' }] };
    const arrayOut = await decodeMongoRow(arrayRow, shape, registry, 'c');
    expect(arrayOut).toEqual({ addr: [{ city: 'X' }] });
    // A primitive value at a `document`-shaped slot is yielded as-is too.
    const stringRow = { addr: 'inline-string' };
    const stringOut = await decodeMongoRow(stringRow, shape, registry, 'c');
    expect(stringOut).toEqual({ addr: 'inline-string' });
  });

  it('null and undefined at array-shaped slots short-circuit without iteration', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        nullableTags: {
          kind: 'array',
          nullable: true,
          element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
        },
      },
    };
    const nullOut = await decodeMongoRow({ nullableTags: null }, shape, registry, 'c');
    expect(nullOut).toEqual({ nullableTags: null });
    const undefOut = await decodeMongoRow({ nullableTags: undefined }, shape, registry, 'c');
    expect(undefOut).toStrictEqual({ nullableTags: null });
  });

  it('null and undefined at document-shaped slots short-circuit without recursion', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        addr: {
          kind: 'document',
          nullable: true,
          fields: {
            city: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
          },
        },
      },
    };
    const nullOut = await decodeMongoRow({ addr: null }, shape, registry, 'c');
    expect(nullOut).toEqual({ addr: null });
    const undefOut = await decodeMongoRow({ addr: undefined }, shape, registry, 'c');
    expect(undefOut).toStrictEqual({ addr: null });
  });

  it('array field whose driver value is not an array is yielded as-is', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        tags: {
          kind: 'array',
          nullable: false,
          element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
        },
      },
    };
    const row = { tags: 'not-actually-an-array' };
    const out = await decodeMongoRow(row, shape, registry, 'c');
    expect(out).toEqual({ tags: 'not-actually-an-array' });
  });

  it('coerces non-Error throw values into the wrapper message', async () => {
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'throws-string@1',
        toWire: (v: string) => v,
        fromWire: () => {
          // Codec authors throwing a non-Error happens — the wrapper has to render something for the message. The cast is a deliberate exercise of `wrapDecodeFailure`'s `error instanceof Error` false-branch (pure type-system: `throw` accepts `unknown`).
          throw 'string-error' as unknown as Error;
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        f: { kind: 'leaf', codecId: 'throws-string@1', nullable: false },
      },
    };
    try {
      await decodeMongoRow({ f: 'wire' }, shape, registry, 'c');
      expect.fail('expected throw');
    } catch (e) {
      if (!isRuntimeError(e)) throw e;
      expect(e.message).toContain('string-error');
      expect(e.cause).toBe('string-error');
    }
  });

  it('serialises non-string wire values for wirePreview when decode throws', async () => {
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'throws@1',
        toWire: (v: string) => v,
        fromWire: () => {
          throw new Error('boom');
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        f: { kind: 'leaf', codecId: 'throws@1', nullable: false },
      },
    };
    try {
      await decodeMongoRow({ f: { nested: 1 } }, shape, registry, 'c');
      expect.fail('expected throw');
    } catch (e) {
      if (!isRuntimeError(e)) throw e;
      const preview = (e.details as { wirePreview: string }).wirePreview;
      expect(preview).toBe('{"nested":1}');
    }
  });

  describe('a decode failure names the document it read', () => {
    const throwingRegistry = () => {
      const registry = newMongoCodecRegistry();
      registry.register(
        mongoCodec({
          typeId: 'throws@1',
          toWire: (v: string) => v,
          fromWire: () => {
            throw new Error('boom');
          },
          dataType: textType,
          fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
        }),
      );
      return registry;
    };
    const shape: MongoResultShape = {
      kind: 'document',
      fields: { f: { kind: 'leaf', codecId: 'throws@1', nullable: false } },
    };

    it('by its ObjectId _id, and previews BSON values in the field', async () => {
      const id = new ObjectId('65f0000000000000000000a1');
      await expect(
        decodeMongoRow(
          { _id: id, f: { owner: id, at: new Date(0) } },
          shape,
          throwingRegistry(),
          'items',
        ),
      ).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
        message:
          "Failed to decode field f of the document with _id 65f0000000000000000000a1 in collection 'items' with codec 'throws@1': boom",
        details: {
          documentId: '65f0000000000000000000a1',
          wirePreview: '{"owner":"65f0000000000000000000a1","at":"1970-01-01T00:00:00.000Z"}',
        },
      });
    });

    it('nested in a command result, by that document`s _id and its own field path', async () => {
      const id = new ObjectId('65f0000000000000000000a2');
      const row: MongoFieldShape = {
        kind: 'document',
        nullable: false,
        row: true,
        fields: shape.fields,
      };
      const insertResult: MongoResultShape = {
        kind: 'document',
        fields: {
          insertedIds: { kind: 'unknown' },
          documents: { kind: 'array', nullable: false, element: row },
        },
      };
      await expect(
        decodeMongoRow(
          { insertedIds: ['a', id], documents: [{ _id: 'a' }, { _id: id, f: 1 }] },
          insertResult,
          throwingRegistry(),
          'items',
        ),
      ).rejects.toMatchObject({
        message:
          "Failed to decode field f of the document with _id 65f0000000000000000000a2 in collection 'items' with codec 'throws@1': boom",
        details: { path: 'f', documentId: '65f0000000000000000000a2' },
      });
    });

    it('by a numeric _id', async () => {
      await expect(
        decodeMongoRow({ _id: 7, f: 1 }, shape, throwingRegistry(), 'items'),
      ).rejects.toMatchObject({
        message:
          "Failed to decode field f of the document with _id 7 in collection 'items' with codec 'throws@1': boom",
        details: { documentId: '7' },
      });
    });

    it('and previews a bigint the driver read with useBigInt64 as its digits and n', async () => {
      await expect(
        decodeMongoRow({ _id: 'a', f: { count: 2n ** 60n } }, shape, throwingRegistry(), 'items'),
      ).rejects.toMatchObject({ details: { wirePreview: '{"count":"1152921504606846976n"}' } });
    });

    it.each([
      ['a function', () => 1, '() => 1'],
      ['a cyclic object', cyclic(), '[object Object]'],
    ])(
      'and previews %s, which JSON cannot write, as its String() text',
      async (_kind, wire, preview) => {
        await expect(
          decodeMongoRow({ _id: 'a', f: wire }, shape, throwingRegistry(), 'items'),
        ).rejects.toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
          details: { wirePreview: preview },
        });
      },
    );

    it('by a string _id, quoted', async () => {
      await expect(
        decodeMongoRow({ _id: 'order-7', f: 1 }, shape, throwingRegistry(), 'items'),
      ).rejects.toMatchObject({
        message:
          "Failed to decode field f of the document with _id \"order-7\" in collection 'items' with codec 'throws@1': boom",
        details: { documentId: '"order-7"' },
      });
    });
  });

  it('truncates long string wirePreviews to 100 chars with an ellipsis', async () => {
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'throws@1',
        toWire: (v: string) => v,
        fromWire: () => {
          throw new Error('boom');
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        f: { kind: 'leaf', codecId: 'throws@1', nullable: false },
      },
    };
    const longString = 'x'.repeat(200);
    try {
      await decodeMongoRow({ f: longString }, shape, registry, 'c');
      expect.fail('expected throw');
    } catch (e) {
      if (!isRuntimeError(e)) throw e;
      const preview = (e.details as { wirePreview: string }).wirePreview;
      expect(preview.length).toBe(103); // 100 chars + '...'
      expect(preview.endsWith('...')).toBe(true);
    }
  });

  it('passes through row fields the shape does not describe', async () => {
    // Polymorphic variants and sidecar fields the contract does not enumerate round-trip verbatim. The shape is a partial lane-vouched description; drop semantics belongs to projection, not to structural decode.
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      },
    };
    const row = {
      type: 'view-product',
      productId: 'prod-1',
      brand: 'TestBrand',
      sub: { nested: true },
    };
    const out = await decodeMongoRow(row, shape, registry, 'events');
    expect(out).toEqual(row);
    expect((out as { sub: object }).sub).toBe(row.sub);
  });

  it('passes through subdocument keys the nested document shape does not describe', async () => {
    // The pass-through invariant is structurally additive at every depth, not just the top level. A nested `kind: 'document'` slot decodes the keys its `fields` enumerates and round-trips the rest. ADR 209 promises future lane work threading concrete value-object subtrees is purely additive, which requires this.
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        address: {
          kind: 'document',
          nullable: false,
          fields: {
            city: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
          },
        },
      },
    };
    const row = {
      address: { city: 'Paris', zip: '75001', country: 'FR' },
    };
    const out = await decodeMongoRow(row, shape, registry, 'users');
    const addr = (out as { address: { city: string; zip: string; country: string } }).address;
    expect(addr.city).toBe('Paris');
    expect(addr.zip).toBe('75001');
    expect(addr.country).toBe('FR');
  });

  it('passes values through for kind unknown anywhere in the tree', async () => {
    const registry = registryWithDefaults();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        raw: { kind: 'unknown' },
      },
    };
    const sentinel = { x: 1 };
    const row = { raw: sentinel };
    const out = await decodeMongoRow(row, shape, registry, 'c');
    expect(out).toEqual({ raw: sentinel });
    expect((out as { raw: object }).raw).toBe(sentinel);
  });

  it('passes through when registry has no entry for codecId', async () => {
    const registry = newMongoCodecRegistry();
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        mystery: { kind: 'leaf', codecId: 'no/such@1', nullable: false },
      },
    };
    const row = { mystery: { keep: true } };
    const out = await decodeMongoRow(row, shape, registry, 'c');
    expect(out).toEqual(row);
  });

  it('wraps codec errors in RUNTIME.DECODE_FAILED with details and cause', async () => {
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'throws@1',
        toWire: (v: string) => v,
        fromWire: () => {
          throw new Error('inner');
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        f: { kind: 'leaf', codecId: 'throws@1', nullable: false },
      },
    };
    try {
      await decodeMongoRow({ f: 'wire' }, shape, registry, 'items');
      expect.fail('expected throw');
    } catch (e) {
      expect(isRuntimeError(e)).toBe(true);
      if (!isRuntimeError(e)) return;
      expect(e.code).toBe('RUNTIME.DECODE_FAILED');
      expect(e.details).toMatchObject({
        collection: 'items',
        path: 'f',
        codec: 'throws@1',
      });
      expect(
        String((e.details as { wirePreview?: string }).wirePreview).length,
      ).toBeLessThanOrEqual(100);
      expect(e.cause).toBeInstanceOf(Error);
      expect((e.cause as Error).message).toBe('inner');
    }
  });

  it('rethrows an InvariantError from a codec unchanged', async () => {
    const original = new InvariantError('codec invariant broke');
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'throws@1',
        toWire: (v: string) => v,
        fromWire: () => {
          throw original;
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: { f: { kind: 'leaf', codecId: 'throws@1', nullable: false } },
    };
    await expect(decodeMongoRow({ f: 'wire' }, shape, registry, 'items')).rejects.toBe(original);
  });

  it('adds the collection and field to a structured RUNTIME.DECODE_FAILED from a codec, keeping its details', async () => {
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'mongo/decimal128@1',
        toWire: (v: string) => v,
        fromWire: (wire: unknown) => {
          throw structuredError(
            'RUNTIME.DECODE_FAILED',
            'mongo/decimal128@1 wire value must be a Decimal128',
            { meta: { codecId: 'mongo/decimal128@1', received: typeof wire } },
          );
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        price: { kind: 'leaf', codecId: 'mongo/decimal128@1', nullable: false },
      },
    };
    try {
      await decodeMongoRow({ price: 19.99 }, shape, registry, 'posts');
      expect.fail('expected throw');
    } catch (e) {
      expect(isRuntimeError(e)).toBe(true);
      if (!isRuntimeError(e)) return;
      expect({ code: e.code, message: e.message, details: e.details }).toEqual({
        code: 'RUNTIME.DECODE_FAILED',
        message:
          "Failed to decode field price in collection 'posts' with codec 'mongo/decimal128@1': mongo/decimal128@1 wire value must be a Decimal128",
        details: {
          codecId: 'mongo/decimal128@1',
          received: 'number',
          collection: 'posts',
          path: 'price',
          codec: 'mongo/decimal128@1',
          wirePreview: '19.99',
        },
      });
      expect(e.cause).toEqual(expect.objectContaining({ code: 'RUNTIME.DECODE_FAILED' }));
    }
  });

  it('passes any structured envelope from a codec through without wrapping', async () => {
    const envelope = structuredError('EXT.CODEC_BROKEN', 'extension codec envelope');
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'structured-ext@1',
        toWire: (v: string) => v,
        fromWire: () => {
          throw envelope;
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        f: { kind: 'leaf', codecId: 'structured-ext@1', nullable: false },
      },
    };
    try {
      await decodeMongoRow({ f: 'wire' }, shape, registry, 'items');
      expect.fail('expected throw');
    } catch (e) {
      expect(e).toBe(envelope);
    }
  });

  it('dispatches all leaf decodes for one row via a single Promise.all', async () => {
    const dA = deferred<string>();
    const dB = deferred<string>();
    const callOrder: string[] = [];
    const registry = newMongoCodecRegistry();
    registry.register(
      mongoCodec({
        typeId: 'slow-a@1',
        toWire: (v: string) => v,
        fromWire: (w: string) => {
          callOrder.push('a-start');
          return dA.promise.then((s) => `${w}:${s}`);
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    registry.register(
      mongoCodec({
        typeId: 'slow-b@1',
        toWire: (v: string) => v,
        fromWire: (w: string) => {
          callOrder.push('b-start');
          return dB.promise.then((s) => `${w}:${s}`);
        },
        dataType: textType,
        fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
      }),
    );
    const shape: MongoResultShape = {
      kind: 'document',
      fields: {
        a: { kind: 'leaf', codecId: 'slow-a@1', nullable: false },
        b: { kind: 'leaf', codecId: 'slow-b@1', nullable: false },
      },
    };
    const p = decodeMongoRow({ a: 'A', b: 'B' }, shape, registry, 'c');
    expect(callOrder).toEqual(['a-start', 'b-start']);
    dB.resolve('B2');
    dA.resolve('A2');
    const out = await p;
    expect(out).toEqual({ a: 'A:A2', b: 'B:B2' });
  });
});
