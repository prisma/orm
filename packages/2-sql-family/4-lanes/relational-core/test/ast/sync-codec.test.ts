import {
  CodecDescriptorImpl,
  type CodecInstanceContext,
  type DataTypeValue,
  dataType,
} from '@internal/framework-components/codec';
import { describe, expect, it } from 'vitest';
import type { Codec, SqlCodecCallContext } from '../../src/exports/ast';
import { SyncCodecImpl } from '../../src/exports/ast';
import { readsDirectly, writesDirectly } from '../../src/exports/family-wiring';

const text = dataType('test/text', { read: (json) => json });

class UpperCodec extends SyncCodecImpl<'test/upper@1', readonly [], string, string> {
  toWireSync(value: string, ctx: SqlCodecCallContext): string {
    return `${value.toLowerCase()}:${ctx.column?.name}`;
  }
  fromWireSync(wire: string, ctx: SqlCodecCallContext): string {
    if (wire === 'bad') throw new Error('unreadable');
    return `${wire.toUpperCase()}:${ctx.column?.name}`;
  }
  toDataTypeValue(value: string): DataTypeValue {
    return this.dataTypeValueOf(value);
  }
  fromDataTypeValue(value: DataTypeValue<string>): string {
    return value.value;
  }
}

class UpperDescriptor extends CodecDescriptorImpl<void> {
  override readonly dataType = text.id;
  override readonly codecId = 'test/upper@1' as const;
  override readonly traits = [] as const;
  override readonly paramsSchema = undefined;
  override factory(): (ctx: CodecInstanceContext) => UpperCodec {
    return () => new UpperCodec(this, text);
  }
}

const descriptor = new UpperDescriptor();
const ctx: SqlCodecCallContext = { column: { table: 'user', name: 'email' } };

class OwnRead extends UpperCodec {
  override async fromWire(wire: string, ctx: SqlCodecCallContext): Promise<string> {
    return `own ${await super.fromWire(wire, ctx)}`;
  }
}

class OwnWrite extends UpperCodec {
  override async toWire(value: string, ctx: SqlCodecCallContext): Promise<string> {
    return `own ${await super.toWire(value, ctx)}`;
  }
}

class DirectBelowOwnRead extends OwnRead {
  override fromWireSync(wire: string): string {
    return `direct ${wire}`;
  }
}

function ways(codec: Codec) {
  return { reads: readsDirectly(codec), writes: writesDirectly(codec) };
}

describe('SyncCodecImpl', () => {
  it('derives the asynchronous methods from the direct ones', async () => {
    const codec = new UpperCodec(descriptor, text);
    expect({
      read: await codec.fromWire('a', ctx),
      written: await codec.toWire('A', ctx),
    }).toEqual({ read: 'A:email', written: 'a:email' });
  });

  it('rejects, and does not throw, when a direct method throws', async () => {
    const read = new UpperCodec(descriptor, text).fromWire('bad', ctx);
    await expect(read).rejects.toThrow('unreadable');
  });

  it('is used directly while both asynchronous methods are the derived ones', () => {
    expect(ways(new UpperCodec(descriptor, text))).toEqual({ reads: true, writes: true });
  });

  it('is not used directly in a direction whose asynchronous method a subclass overrides', () => {
    expect({
      ownRead: ways(new OwnRead(descriptor, text)),
      ownWrite: ways(new OwnWrite(descriptor, text)),
      directBelowOwnRead: ways(new DirectBelowOwnRead(descriptor, text)),
    }).toEqual({
      ownRead: { reads: false, writes: true },
      ownWrite: { reads: true, writes: false },
      directBelowOwnRead: { reads: false, writes: true },
    });
  });

  it('is not used directly when an instance replaces an asynchronous method', () => {
    const codec = new UpperCodec(descriptor, text);
    codec.fromWire = async () => 'replaced';
    expect(ways(codec)).toEqual({ reads: false, writes: true });
  });

  it('does not take a codec that only has the asynchronous methods for a direct one', () => {
    const { dataType, id } = new UpperCodec(descriptor, text);
    const codec: Codec = {
      id,
      dataType,
      fromWire: async (wire) => wire,
      toWire: async (value) => value,
      toDataTypeValue: () => text.valueFrom('', {}),
      fromDataTypeValue: (value) => value.value,
    };
    expect(ways(codec)).toEqual({ reads: false, writes: false });
  });
});
