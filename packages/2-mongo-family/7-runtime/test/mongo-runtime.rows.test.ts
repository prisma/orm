import type { PlanMeta } from '@internal/contract/types';
import { type DataTypeValue, dataType, readJsonString } from '@internal/framework-components/codec';
import type { RuntimeExecuteOptions } from '@internal/framework-components/runtime';
import { mongoCodec, newMongoCodecRegistry } from '@internal/mongo-codec';
import type { MongoAdapter, MongoDriver, MongoLoweredDraft } from '@internal/mongo-lowering';
import type { MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { AggregateWireCommand } from '@internal/mongo-wire';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MongoMiddleware } from '../src/mongo-middleware';
import { createMongoRuntime } from '../src/mongo-runtime';
import { testContract } from './mongo-middleware-fixtures';

const textType = dataType('test/text', { read: (json) => readJsonString('test/text', json) });
const meta: PlanMeta = {
  target: 'mongo',
  targetFamily: 'mongo',
  storageHash: 'test',
  lane: 'orm',
};
const plan = {
  collection: 'users',
  command: { kind: 'find', filter: {} },
  meta,
  resultShape: {
    kind: 'document',
    fields: { name: { kind: 'leaf', codecId: 'test/traced@1', nullable: false } },
  },
} as unknown as MongoQueryPlan<{ name: string }>;

interface Options {
  readonly names?: readonly string[];
  readonly closeError?: Error;
  readonly onRow?: () => void;
  readonly onQuery?: NonNullable<MongoMiddleware['intercept']>['onQuery'];
}

function setup({ names = ['a', 'b'], closeError, onRow, onQuery }: Options = {}) {
  const trace: string[] = [];
  const codecs = newMongoCodecRegistry();
  codecs.register(
    mongoCodec({
      typeId: 'test/traced@1',
      fromWire: (wire: string): string => {
        trace.push(`decode ${wire}`);
        if (wire === 'bad') throw new Error('cannot decode');
        return wire.toUpperCase();
      },
      toWire: (value: string) => value,
      dataType: textType,
      fromDataTypeValue: (value: DataTypeValue<string>) => value.value,
    }),
  );
  const driver = {
    execute: () => {
      trace.push('sent');
      let index = 0;
      const iterator = {
        next: async () => {
          const name = names[index++];
          if (name === undefined) return { done: true, value: undefined };
          trace.push(`driver ${name}`);
          return { done: false, value: { name } };
        },
        return: async () => {
          trace.push('closed');
          if (closeError) throw closeError;
          return { done: true, value: undefined };
        },
      };
      return { [Symbol.asyncIterator]: () => iterator };
    },
    close: async () => {},
  } as unknown as MongoDriver;
  const wireCommand = new AggregateWireCommand('users', []);
  const adapter = {
    familyId: 'mongo',
    targetId: 'mongo',
    lower: async () => wireCommand,
    structuralLower: (): MongoLoweredDraft => ({
      kind: 'rawAggregate',
      collection: 'users',
      pipeline: [],
    }),
    resolveParams: async () => wireCommand,
  } as unknown as MongoAdapter;
  const middleware: MongoMiddleware = {
    name: 'trace',
    ...(onQuery ? { intercept: { onQuery } } : {}),
    async onRow(row) {
      trace.push(`onRow ${row['name']}`);
      onRow?.();
    },
    async activityEnded(_activity, result) {
      if (result.kind !== 'statement' || result.returns !== 'rows') return;
      trace.push(`ended ${result.outcome} ${result.rowCount} ${result.source}`);
    },
  };
  const runtime = createMongoRuntime({
    context: { contract: testContract, codecs, applyMutationDefaults: () => [] },
    adapter,
    driver,
    middleware: [middleware],
  });
  return { runtime, trace };
}

type Setup = ReturnType<typeof setup>;

const ways = [
  [
    'a query',
    async ({ runtime }: Setup, options?: RuntimeExecuteOptions) => ({
      rows: runtime.query(plan, options),
    }),
  ],
  [
    'a prepared query',
    async ({ runtime }: Setup, options?: RuntimeExecuteOptions) => {
      const statement = await runtime.prepare({}, () => plan);
      return { rows: statement.query(runtime, {}, options) };
    },
  ],
] as const;

const done = { done: true, value: undefined };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(ways)('the rows of %s', (_name, way) => {
  it.each(['awaited', 'looped over'])(
    'pass onRow, the row count and decoding in order, %s',
    async (mode) => {
      const test = setup();
      const { rows } = await way(test);

      const read: unknown[] = [];
      if (mode === 'awaited') read.push(...(await rows));
      else for await (const row of rows) read.push(row);

      expect({ read, trace: test.trace }).toEqual({
        read: [{ name: 'A' }, { name: 'B' }],
        trace: [
          'sent',
          'driver a',
          'onRow a',
          'decode a',
          'driver b',
          'onRow b',
          'decode b',
          'ended succeeded 2 driver',
        ],
      });
    },
  );

  it('are rows, not promises, when a library has replaced the global Promise', async () => {
    vi.stubGlobal(
      'Promise',
      class extends Promise<unknown> {
        done() {}
      },
    );
    const looped: unknown[] = [];
    for await (const row of (await way(setup())).rows) {
      looped.push(row);
      if (looped.length > 2) break;
    }

    const expected = [{ name: 'A' }, { name: 'B' }];
    expect({ awaited: await (await way(setup())).rows, looped }).toEqual({
      awaited: expected,
      looped: expected,
    });
  });

  it('report the decoding error, not the one that closing raises', async () => {
    const test = setup({ names: ['bad'], closeError: new Error('close failed') });
    const { rows } = await way(test);

    await expect(rows.toArray()).rejects.toMatchObject({ code: 'RUNTIME.DECODE_FAILED' });
    expect(test.trace.slice(3)).toEqual(['decode bad', 'closed', 'ended failed 1 driver']);
  });

  it('are decoded and counted without onRow when middleware supplies them', async () => {
    const test = setup({ onQuery: async () => ({ rows: [{ name: 'c' }] }) });
    const { rows } = await way(test);

    expect(await rows).toEqual([{ name: 'C' }]);
    expect(test.trace).toEqual(['decode c', 'ended succeeded 1 middleware']);
  });

  it('are refused with the row that arrives after the signal aborts', async () => {
    const test = setup();
    const controller = new AbortController();
    const { rows } = await way(test, { signal: controller.signal });

    await expect(
      (async () => {
        for await (const _row of rows) controller.abort();
      })(),
    ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'stream' } });
    expect(test.trace.slice(4)).toEqual(['driver b', 'onRow b', 'closed', 'ended failed 2 driver']);
  });

  it('end when the signal aborts after the last row', async () => {
    const test = setup({ names: ['a'] });
    const controller = new AbortController();
    const { rows } = await way(test, { signal: controller.signal });

    for await (const _row of rows) controller.abort();

    expect(test.trace.at(-1)).toBe('ended succeeded 1 driver');
  });

  it('answer overlapping reads in order and stop once', async () => {
    const test = setup();
    const iterator = (await way(test)).rows[Symbol.asyncIterator]();

    const results = await Promise.all([iterator.next(), iterator.return?.(), iterator.next()]);

    expect(results).toEqual([{ done: false, value: { name: 'A' } }, done, done]);
    expect(test.trace.slice(4)).toEqual(['closed', 'ended stopped 1 driver']);
  });

  it('send nothing when the caller stops before the first read', async () => {
    const test = setup();
    const iterator = (await way(test)).rows[Symbol.asyncIterator]();

    await iterator.return?.();

    expect(await iterator.next()).toEqual(done);
    expect(test.trace).toEqual([]);
  });
});
