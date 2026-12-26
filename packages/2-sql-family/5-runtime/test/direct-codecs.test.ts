import type { JsonValue } from '@internal/contract/types';
import { AsyncIterableResult } from '@internal/framework-components/runtime';
import {
  type Codec,
  ColumnRef,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildDecodeContext,
  recordDecoder,
  sqlNativeArrayListDecoder,
  valuesDecoder,
} from '../src/codecs/decoding';
import { encodeParamsWithMetadata, type ParamMetadata } from '../src/codecs/encoding';
import { defineTestCodec, directTestCodec } from './test-codec';
import { buildTestContractCodecs } from './utils';

let events: string[];
let unhandled: unknown[];
const recordUnhandled = (reason: unknown) => {
  unhandled.push(reason);
};

beforeEach(() => {
  events = [];
  unhandled = [];
  process.on('unhandledRejection', recordUnhandled);
});

afterEach(() => {
  process.off('unhandledRejection', recordUnhandled);
});

const refuse = (what: string) => {
  throw new Error(`${what} failed`);
};

const direct = directTestCodec('test/direct@1', {
  fromWire: (wire) => {
    events.push(`direct ${wire}`);
    return wire === 'bad' ? refuse('direct') : `d:${wire}`;
  },
  toWire: (value) => {
    events.push(`direct ${value}`);
    return value === 'bad' ? refuse('direct') : `d:${value}`;
  },
});

const waits: Codec = defineTestCodec<'test/waits@1', readonly [], JsonValue, JsonValue>({
  typeId: 'test/waits@1',
  fromWire: async (wire) => {
    events.push(`waits ${wire}`);
    return wire === 'bad' ? refuse('waits') : `w:${wire}`;
  },
  toWire: async (value) => {
    events.push(`waits ${value}`);
    return value === 'bad' ? refuse('waits') : `w:${value}`;
  },
});

const ownRead = Object.assign(directTestCodec('test/own-read@1'), {
  fromWire: async (wire: unknown) => `own:${wire}`,
});
const ownWrite = Object.assign(directTestCodec('test/own-write@1'), {
  toWire: async (value: unknown) => `own:${value}`,
});

const codecs: Codec[] = [direct, waits, ownRead, ownWrite];
const contractCodecs = buildTestContractCodecs(codecs);

type Column = readonly [alias: string, codecId?: string, many?: true];

function decodeContextOf(...columns: Column[]) {
  const projection = columns.map(([alias, codecId, many]) =>
    ProjectionItem.of(
      alias,
      ColumnRef.of('user', alias),
      codecId ? { codecId, ...(many ? { many } : {}) } : undefined,
    ),
  );
  const ast = SelectAst.from(TableSource.named('user')).withProjection(projection);
  return buildDecodeContext(ast, contractCodecs);
}

const records = (...columns: Column[]) =>
  recordDecoder(decodeContextOf(...columns), {}, sqlNativeArrayListDecoder);

const settleUnhandled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('decoding a row with codecs that never wait', () => {
  it('returns the row without a promise', () => {
    const decode = records(['a', 'test/direct@1'], ['b'], ['c', 'test/direct@1']);
    expect(decode({ a: '1', b: '2', c: null })).toEqual({ a: 'd:1', b: '2', c: null });
  });

  it('returns the row without a promise when the only value that would wait is NULL', () => {
    const decode = records(
      ['a', 'test/direct@1'],
      ['b', 'test/waits@1'],
      ['c', 'test/waits@1', true],
    );
    expect(decode({ a: '1', b: null, c: null })).toEqual({ a: 'd:1', b: null, c: null });
  });

  it('reads every direct value before a waiting or list column starts, and keeps the column order', async () => {
    const decode = records(
      ['a', 'test/waits@1'],
      ['b', 'test/direct@1'],
      ['c', 'test/direct@1', true],
      ['d', 'test/direct@1'],
    );
    const decoded = await decode({ a: '1', b: '2', c: ['3', null], d: '4' });

    expect({ events, entries: Object.entries(decoded) }).toEqual({
      events: ['direct 2', 'direct 4', 'waits 1', 'direct 3'],
      entries: [
        ['a', 'w:1'],
        ['b', 'd:2'],
        ['c', ['d:3', null]],
        ['d', 'd:4'],
      ],
    });
  });

  it('calls an overridden fromWire', async () => {
    const decode = records(['a', 'test/own-read@1'], ['b', 'test/own-write@1']);
    expect(await decode({ a: '1', b: '2' })).toEqual({ a: 'own:1', b: '2' });
  });

  it('fails once, without starting the waiting codec, when both would fail', async () => {
    const decode = records(['a', 'test/waits@1'], ['b', 'test/direct@1']);
    const read = async () => decode({ a: 'bad', b: 'bad' });

    await expect(read()).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: "Failed to decode column user.b with codec 'test/direct@1': direct failed",
      details: { table: 'user', column: 'b', codec: 'test/direct@1', wirePreview: 'bad' },
      cause: new Error('direct failed'),
    });
    await settleUnhandled();
    expect({ events, unhandled }).toEqual({ events: ['direct bad'], unhandled: [] });
  });

  it('reports a codec failure before a malformed include', () => {
    const projection = [
      ProjectionItem.of('posts', SubqueryExpr.of(SelectAst.from(TableSource.named('post')))),
      ProjectionItem.of('a', ColumnRef.of('user', 'a'), { codecId: 'test/direct@1' }),
    ];
    const ast = SelectAst.from(TableSource.named('user')).withProjection(projection);
    const decode = recordDecoder(
      buildDecodeContext(ast, contractCodecs),
      {},
      sqlNativeArrayListDecoder,
    );

    expect(decode({ posts: '[1]', a: '1' })).toEqual({ posts: [1], a: 'd:1' });
    expect(() => decode({ posts: '[', a: 'bad' })).toThrow('direct failed');
    expect(() => decode({ posts: '[', a: '1' })).toThrow('Failed to parse JSON array');
  });

  it('refuses a row once the signal is aborted, before any codec is called', () => {
    const controller = new AbortController();
    const decode = recordDecoder(
      decodeContextOf(['a', 'test/direct@1']),
      { signal: controller.signal },
      sqlNativeArrayListDecoder,
    );
    expect(decode({ a: '1' })).toEqual({ a: 'd:1' });
    controller.abort();
    expect(() => decode({ a: '2' })).toThrow(
      expect.objectContaining({ code: 'RUNTIME.ABORTED', details: { phase: 'decode' } }),
    );
    expect(events).toEqual(['direct 1']);
  });

  it('starts no waiting codec when a direct one aborts the signal', () => {
    const controller = new AbortController();
    const aborts = directTestCodec('test/aborts@1', { fromWire: () => controller.abort() });
    const ast = SelectAst.from(TableSource.named('user')).withProjection([
      ProjectionItem.of('a', ColumnRef.of('user', 'a'), { codecId: 'test/waits@1' }),
      ProjectionItem.of('b', ColumnRef.of('user', 'b'), { codecId: 'test/aborts@1' }),
    ]);
    const decode = recordDecoder(
      buildDecodeContext(ast, buildTestContractCodecs([waits, aborts])),
      { signal: controller.signal },
      sqlNativeArrayListDecoder,
    );
    expect(() => decode({ a: '1', b: '2' })).toThrow(
      expect.objectContaining({ code: 'RUNTIME.ABORTED', details: { phase: 'decode' } }),
    );
    expect(events).toEqual([]);
  });
});

describe('decoding a row that arrives as a list of values', () => {
  const values = (names: readonly string[], ...columns: Column[]) =>
    valuesDecoder(names, decodeContextOf(...columns), {}, sqlNativeArrayListDecoder);

  it('reads each column at its position, in the order of the projection', () => {
    const decode = values(['b', 'a'], ['a', 'test/direct@1'], ['b']);
    const decoded = decode(['2', '1']);
    expect(Object.entries(decoded)).toEqual([
      ['a', 'd:1'],
      ['b', '2'],
    ]);
  });

  it('waits only for a column that has to wait', async () => {
    const decode = values(['a', 'b'], ['a', 'test/waits@1'], ['b', 'test/direct@1']);
    expect(await decode(['1', '2'])).toEqual({ a: 'w:1', b: 'd:2' });
    expect(events).toEqual(['direct 2', 'waits 1']);
  });

  it('takes the last value of a repeated column name, as a record of the row holds', () => {
    const undeclared = decodeContextOf();
    const decode = valuesDecoder(['a', 'b', 'a'], undeclared, {}, sqlNativeArrayListDecoder);
    expect(Object.entries(decode(['1', '2', '3']))).toEqual([
      ['a', '3'],
      ['b', '2'],
    ]);
    expect(values(['a', 'b', 'a'], ['a', 'test/direct@1'])(['1', '2', '3'])).toEqual({ a: 'd:3' });
  });

  it('refuses the first row that lacks a column, as for a record', () => {
    const columns: Column[] = [['a'], ['email']];
    const failure = expect.objectContaining({
      code: 'RUNTIME.DECODE_FAILED',
      details: { alias: 'email', expectedAliases: ['a', 'email'], presentKeys: ['a'] },
    });
    const decodeValues = values(['a'], ...columns);
    expect(() => decodeValues(['1'])).toThrow(failure);
    expect(() => records(...columns)({ a: '1' })).toThrow(failure);
  });
});

describe('encoding parameters with codecs that never wait', () => {
  const encode = (...params: (readonly [value: unknown, codecId?: string, many?: true])[]) =>
    encodeParamsWithMetadata(
      params.map(([value]) => value),
      params.map(
        ([, codecId, many]): ParamMetadata => ({
          codec: codecId ? { codecId, ...(many ? { many } : {}) } : undefined,
          name: undefined,
        }),
      ),
      {},
      contractCodecs,
    );

  it('writes every direct value before a waiting or list parameter starts', async () => {
    const encoded = await encode(
      ['1', 'test/waits@1'],
      ['2', 'test/direct@1'],
      [['3', null], 'test/direct@1', true],
      ['4', 'test/direct@1'],
      [undefined, 'test/direct@1'],
      ['5'],
    );
    expect({ encoded, events, frozen: Object.isFrozen(encoded) }).toEqual({
      encoded: ['w:1', 'd:2', ['d:3', null], 'd:4', null, '5'],
      events: ['direct 2', 'direct 4', 'waits 1', 'direct 3'],
      frozen: true,
    });
  });

  it('calls an overridden toWire', async () => {
    expect(await encode(['1', 'test/own-write@1'], ['2', 'test/own-read@1'])).toEqual([
      'own:1',
      '2',
    ]);
  });

  it('fails once, without starting the waiting codec, when both would fail', async () => {
    await expect(encode(['bad', 'test/waits@1'], ['bad', 'test/direct@1'])).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message: "Failed to encode parameter param[1] with codec 'test/direct@1': direct failed",
      details: { label: 'param[1]', codec: 'test/direct@1', paramIndex: 1 },
      cause: new Error('direct failed'),
    });
    await settleUnhandled();
    expect({ events, unhandled }).toEqual({ events: ['direct bad'], unhandled: [] });
  });

  it('starts no waiting codec when a direct one aborts the signal', async () => {
    const controller = new AbortController();
    const aborts = directTestCodec('test/aborts@1', { toWire: () => controller.abort() });
    await expect(
      encodeParamsWithMetadata(
        ['1', '2'],
        ['test/waits@1', 'test/aborts@1'].map((codecId) => ({
          codec: { codecId },
          name: undefined,
        })),
        { signal: controller.signal },
        buildTestContractCodecs([waits, aborts]),
      ),
    ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'encode' } });
    expect(events).toEqual([]);
  });

  it('resolves a value that is a promise, with and without a codec', async () => {
    const queryResult = new AsyncIterableResult(
      (async function* () {
        yield 'row';
      })(),
    );
    const encoded = await encode(
      [Promise.resolve('direct'), 'test/own-read@1'],
      [queryResult, 'test/own-read@1'],
      [Promise.resolve('no codec')],
      [[Promise.resolve('in a list')], 'test/own-read@1', true],
    );
    expect(encoded).toEqual(['direct', ['row'], 'no codec', ['in a list']]);
  });

  it('reports a rejected promise given as a value as a failure to encode it', async () => {
    await expect(
      encode([Promise.reject(new Error('no name')), 'test/own-read@1']),
    ).rejects.toMatchObject({ code: 'RUNTIME.ENCODE_FAILED', cause: new Error('no name') });
  });

  it('treats a promise as one when a library has replaced the global Promise', async () => {
    vi.stubGlobal(
      'Promise',
      class extends Promise<unknown> {
        done() {}
      },
    );
    try {
      const later = async (value: unknown) => value;
      const reject = async () => refuse('caller');
      expect(later(1)).not.toBeInstanceOf(Promise);

      expect(
        await encode(
          [later('direct'), 'test/own-read@1'],
          [later('no codec')],
          ['1', 'test/waits@1'],
          [[later('in a list')], 'test/own-read@1', true],
        ),
      ).toEqual(['direct', 'no codec', 'w:1', ['in a list']]);

      await expect(
        encode([reject()], [[reject()], 'test/direct@1', true], ['bad', 'test/direct@1']),
      ).rejects.toThrow('direct failed');
      await settleUnhandled();
      expect(unhandled).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves no rejection unhandled when a direct codec fails beside promises given as values', async () => {
    const later = (reason: string) =>
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error(reason)), 1));
    let queried = false;
    const queryResult = new AsyncIterableResult(
      (async function* () {
        queried = true;
        yield 'row';
      })(),
    );
    await expect(
      encode(
        [later('before'), 'test/own-read@1'],
        [queryResult, 'test/own-read@1'],
        ['bad', 'test/direct@1'],
        [later('after')],
        [[later('in a list')], 'test/own-read@1', true],
      ),
    ).rejects.toThrow('direct failed');
    await settleUnhandled();
    expect({ unhandled, queried }).toEqual({ unhandled: [], queried: false });
  });
});
