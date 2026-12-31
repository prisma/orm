import { mock } from 'node:test';
import {
  CodecDescriptorImpl,
  type CodecInstanceContext,
  type DataTypeValue,
  dataType,
} from '@internal/framework-components/codec';
import { describe, expect, it, vi } from 'vitest';
import type { Codec, SqlCodecCallContext } from '../../src/exports/ast';
import { SqlTextCodec, SyncCodecImpl } from '../../src/exports/ast';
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

// All of this worked with the codecs of release 8.0, so it has to go on working: docs/oss/versioning.md, "What stays compatible".
describe('an asynchronous method away from its codec', () => {
  class LowerCodec extends UpperCodec {
    override fromWireSync(wire: string): string {
      return wire.toLowerCase();
    }
  }
  const upper = () => new UpperCodec(descriptor, text);
  const lower = () => new LowerCodec(descriptor, text);

  it('converts when it is taken off', async () => {
    const { fromWire, toWire } = upper();

    expect([await fromWire('a', ctx), await toWire('A', ctx)]).toEqual(['A:email', 'a:email']);
  });

  it('converts in the way of its own class when it is borrowed', async () => {
    const { fromWire } = upper();

    expect([
      await fromWire.call(lower(), 'aB', ctx),
      await fromWire.bind(lower())('aB', ctx),
      await UpperCodec.prototype.fromWire.call(lower(), 'aB', ctx),
      await lower().fromWire('aB', ctx),
    ]).toEqual(['AB:email', 'AB:email', 'AB:email', 'ab']);
  });

  it('is used, and not the direct one, by a codec that it was assigned to', async () => {
    const codec = lower();
    codec.fromWire = upper().fromWire;

    expect(ways(codec)).toEqual({ reads: false, writes: true });
    expect(await codec.fromWire('aB', ctx)).toBe('AB:email');
  });

  it('is the same for each codec of a class, and another one for each class', () => {
    expect(upper().fromWire).toBe(upper().fromWire);
    expect(lower().fromWire).not.toBe(upper().fromWire);
    expect(ways(lower())).toEqual({ reads: true, writes: true });
  });

  it('runs a direct method that was replaced on its own codec, as by a spy', async () => {
    const codec = new UpperCodec(descriptor, text);
    const read = vi.spyOn(codec, 'fromWireSync').mockReturnValue('mocked');
    const written = vi.spyOn(codec, 'toWireSync');

    expect(ways(codec)).toEqual({ reads: false, writes: false });
    expect([await codec.fromWire('a', ctx), await codec.toWire('A', ctx)]).toEqual([
      'mocked',
      'a:email',
    ]);
    expect([read, written].map((spy) => spy.mock.calls.length)).toEqual([1, 1]);
    expect(await codec.fromWire.call(new UpperCodec(descriptor, text), 'a', ctx)).toBe('A:email');
  });

  it('runs the one of its own class for a subclass that calls super, also when a spy is on the codec', async () => {
    class Sub extends UpperCodec {
      override async fromWire(wire: string, ctx: SqlCodecCallContext): Promise<string> {
        return super.fromWire(wire, ctx);
      }
      override fromWireSync(): string {
        return 'of the subclass';
      }
    }
    const codec = new Sub(descriptor, text);
    vi.spyOn(codec, 'fromWireSync').mockReturnValue('mocked');

    expect(await codec.fromWire('a', ctx)).toBe('A:email');
  });

  it('that somebody replaced on the class is used', async () => {
    class Patched extends UpperCodec {
      override fromWireSync(): string {
        return 'direct';
      }
    }
    const codec = new Patched(descriptor, text);
    Patched.prototype.fromWire = async () => 'patched';

    expect(ways(codec)).toEqual({ reads: false, writes: true });
  });
});

/** What the runtime does with a codec: the direct method where it may, and otherwise the asynchronous one. */
async function runtimeUses(codec: SyncCodecImpl<string, readonly [], string, string>) {
  const { reads, writes } = ways(codec);
  return [
    reads ? codec.fromWireSync('aB', ctx) : await codec.fromWire('aB', ctx),
    writes ? codec.toWireSync('aB', ctx) : await codec.toWire('aB', ctx),
  ];
}

describe('a class whose methods somebody replaced before it had a codec', () => {
  /** Two classes of its own for each test, because each one changes them. The child has other direct methods than its parent. */
  function classes() {
    class Parent extends UpperCodec {
      override fromWireSync(wire: string): string {
        return `parent ${wire}`;
      }
      override toWireSync(value: string): string {
        return `parent ${value}`;
      }
    }
    class Child extends Parent {
      override fromWireSync(wire: string): string {
        return `child ${wire}`;
      }
      override toWireSync(value: string): string {
        return `child ${value}`;
      }
    }
    return { Parent, Child };
  }
  type Prototype = Pick<UpperCodec, 'fromWire' | 'toWire'>;
  const directions = ['fromWire', 'toWire'] as const;
  /** Wraps both methods, and gives what takes the wrappers back by assignment, as `node:test` does. */
  function wrap(prototype: Prototype) {
    const undo = directions.map((name) => {
      const own = prototype[name];
      prototype[name] = async function (this: UpperCodec, ...args) {
        return `wrapped ${await own.apply(this, args)}`;
      };
      return () => {
        prototype[name] = own;
      };
    });
    return () => {
      for (const one of undo) one();
    };
  }
  const own = ['child aB', 'child aB'];

  it('converts in its own way when its parent is wrapped, and after that', async () => {
    const { Parent, Child } = classes();
    new Parent(descriptor, text);
    const unwrap = wrap(Parent.prototype);
    const codec = new Child(descriptor, text);
    const { fromWire, toWire } = codec;

    expect(ways(codec)).toEqual({ reads: true, writes: true });
    expect(await runtimeUses(codec)).toEqual(own);
    expect([await fromWire('aB', ctx), await toWire('aB', ctx)]).toEqual(own);
    unwrap();
    expect([
      await runtimeUses(codec),
      await runtimeUses(new Child(descriptor, text)),
      [await codec.fromWire('aB', ctx), await codec.toWire('aB', ctx)],
    ]).toEqual([own, own, own]);
  });

  it.each([
    [
      'by assignment',
      (prototype: Prototype) => {
        const mocks = directions.map((name) => mock.method(prototype, name, async () => 'mocked'));
        return () => {
          for (const one of mocks) one.mock.restore();
        };
      },
    ],
    [
      'by deletion',
      (prototype: Prototype) => {
        for (const name of directions) prototype[name] = async () => 'mocked';
        return () => {
          for (const name of directions) Reflect.deleteProperty(prototype, name);
        };
      },
    ],
  ])(
    'converts in its own way with the next codec when its own mock was taken back %s',
    async (_how, mockBoth) => {
      const { Child } = classes();
      const restore = mockBoth(Child.prototype);
      expect(await runtimeUses(new Child(descriptor, text))).toEqual(['mocked', 'mocked']);
      restore();

      const next = new Child(descriptor, text);
      expect(ways(next)).toEqual({ reads: true, writes: true });
      expect(await runtimeUses(next)).toEqual(own);
    },
  );

  it('keeps a stub that is on the class and on the one above, also when another codec is made', async () => {
    const { Parent, Child } = classes();
    const codec = new Child(descriptor, text);
    const taken = [Parent.prototype, Child.prototype].map((prototype) => {
      const { fromWire, toWire } = prototype;
      return () => Object.assign(prototype, { fromWire, toWire });
    });
    const stub = async () => 'stub';
    Object.assign(Parent.prototype, { fromWire: stub, toWire: stub });
    Object.assign(Child.prototype, { fromWire: stub, toWire: stub });
    const other = new Child(descriptor, text);

    expect([await runtimeUses(codec), await runtimeUses(other)]).toEqual([
      ['stub', 'stub'],
      ['stub', 'stub'],
    ]);
    for (const undo of taken) undo();
    expect([await runtimeUses(codec), await runtimeUses(other)]).toEqual([own, own]);
  });

  it('keeps a written method of a class above, also when that one is wrapped', async () => {
    const { Parent } = classes();
    class Written extends Parent {
      override async fromWire(wire: string): Promise<string> {
        return `written ${wire}`;
      }
      override async toWire(value: string): Promise<string> {
        return `written ${value}`;
      }
    }
    class Below extends Written {
      override fromWireSync(wire: string): string {
        return `below ${wire}`;
      }
      override toWireSync(value: string): string {
        return `below ${value}`;
      }
    }
    const unwrap = wrap(Written.prototype);
    const codec = new Below(descriptor, text);

    expect(await runtimeUses(codec)).toEqual(['wrapped written aB', 'wrapped written aB']);
    unwrap();
    expect(await runtimeUses(codec)).toEqual(['written aB', 'written aB']);
    expect(await runtimeUses(new Below(descriptor, text))).toEqual(['written aB', 'written aB']);
  });
});

it('a class that writes both methods, each calling super, converts once', async () => {
  class Marked extends UpperCodec {
    override fromWireSync(wire: string, ctx: SqlCodecCallContext): string {
      return `<${super.fromWireSync(wire, ctx)}>`;
    }
    override toWireSync(value: string, ctx: SqlCodecCallContext): string {
      return `<${super.toWireSync(value, ctx)}>`;
    }
    override async fromWire(wire: string, ctx: SqlCodecCallContext): Promise<string> {
      return `<${await super.fromWire(wire, ctx)}>`;
    }
    override async toWire(value: string, ctx: SqlCodecCallContext): Promise<string> {
      return `<${await super.toWire(value, ctx)}>`;
    }
  }

  expect(await runtimeUses(new Marked(descriptor, text))).toEqual(['<AB:email>', '<ab:email>']);
});

// Extending one of our codecs and wrapping an instance of one both worked on release 8.0, so they have to go on working. `fromWireSync` and `toWireSync` are new since then.
describe('a codec that builds on one of ours', () => {
  class Trimmed extends SqlTextCodec {
    override async fromWire(wire: string, ctx: SqlCodecCallContext): Promise<string> {
      return (await super.fromWire(wire, ctx)).trim();
    }
    override async toWire(value: string, ctx: SqlCodecCallContext): Promise<string> {
      return `${await super.toWire(value, ctx)} `;
    }
  }
  class TrimmedSync extends SqlTextCodec {
    override fromWireSync(wire: string, ctx: SqlCodecCallContext): string {
      return super.fromWireSync(wire, ctx).trim();
    }
    override toWireSync(value: string, ctx: SqlCodecCallContext): string {
      return `${super.toWireSync(value, ctx)} `;
    }
  }
  const inner = new SqlTextCodec(descriptor, text);
  const wrapping: Codec = {
    id: inner.id,
    dataType: inner.dataType,
    fromWire: async (wire, ctx) => (await inner.fromWire(wire as string, ctx)).trim(),
    toWire: async (value, ctx) => `${await inner.toWire(value as string, ctx)} `,
    toDataTypeValue: (value) => inner.toDataTypeValue(value as string),
    fromDataTypeValue: (value) => value.value,
  };

  it.each([
    ['overrides the asynchronous methods and calls super', new Trimmed(descriptor, text), false],
    ['overrides the direct methods and calls super', new TrimmedSync(descriptor, text), true],
    ['calls the methods of an instance that it holds', wrapping, false],
  ])('converts when it %s', async (_how, codec: Codec, direct) => {
    expect([await codec.fromWire(' a ', ctx), await codec.toWire('a', ctx)]).toEqual(['a', 'a ']);
    expect(ways(codec)).toEqual({ reads: direct, writes: direct });
  });
});
