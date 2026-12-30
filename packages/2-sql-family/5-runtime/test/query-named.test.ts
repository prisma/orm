import { type AsyncIterableResult, mapRows } from '@internal/framework-components/runtime';
import type { SqlQueryable } from '@internal/sql-relational-core/ast';
import { queryNamed } from '@internal/sql-relational-core/family-wiring';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  type ActivityExecuteOptions,
  type ActivityHandle,
  startActivityOn,
} from '../src/activity-handle';
import {
  type DecodeContext,
  recordDecoder,
  sqlNativeArrayListDecoder,
  valuesDecoder,
} from '../src/codecs/decoding';
import { type ActivityRoute, SqlRuntimeBase, withTransaction } from '../src/sql-runtime';
import { answers, queryRowsSetup, readers } from './query-rows-fixtures';
import { defineTestCodec, directTestCodec } from './test-codec';

const direct = directTestCodec('test/direct@1', { fromWire: (wire: unknown) => `d:${wire}` });
const waits = defineTestCodec({
  typeId: 'test/waits@1',
  toWire: (value: unknown) => value,
  fromWire: async (wire: unknown) => `w:${wire}`,
  toDataTypeValue: () => null,
  fromDataTypeValue: (value) => value.value,
});
const refuses = directTestCodec('test/refuses@1', {
  fromWire: () => {
    throw new Error('no');
  },
});

function contextOf(overrides: Partial<DecodeContext>): DecodeContext {
  return {
    aliases: ['id', 'created_at', 'tags', 'posts'],
    codecs: new Map([
      ['id', direct],
      ['created_at', waits],
      ['tags', direct],
    ]),
    columnRefs: new Map([['id', { table: 'users', column: 'id' }]]),
    includeAliases: new Set(['posts']),
    manyAliases: new Set(['tags']),
    aliasSource: 'projection',
    ...overrides,
  };
}

const columns = ['id', 'created_at', 'tags', 'posts'];
const cells = [1, 2, ['a', 'b'], '[{"id":3}]'];
const record = Object.fromEntries(columns.map((column, index) => [column, cells[index]]));

const decoders = {
  'a list of values': async (context: DecodeContext, names: Record<string, string>) =>
    valuesDecoder(columns, context, {}, sqlNativeArrayListDecoder, names)(cells),
  'a record': async (context: DecodeContext, names: Record<string, string>) =>
    recordDecoder(context, {}, sqlNativeArrayListDecoder, names)(record),
};

describe.each(Object.entries(decoders))(
  'a row decoded from %s under other names',
  (_name, decode) => {
    it('has every kind of column under its name, in the order of the columns', async () => {
      const names = { id: 'key', created_at: 'createdAt', tags: 'labels', posts: 'articles' };

      const row = await decode(contextOf({}), names);

      expect(row).toEqual({
        key: 'd:1',
        createdAt: 'w:2',
        labels: ['d:a', 'd:b'],
        articles: [{ id: 3 }],
      });
      expect(Object.keys(row)).toEqual(['key', 'createdAt', 'labels', 'articles']);
    });

    it('keeps apart columns that swap their names', async () => {
      const names = { id: 'created_at', created_at: 'id', tags: 'tags', posts: 'posts' };

      expect(await decode(contextOf({}), names)).toMatchObject({ created_at: 'd:1', id: 'w:2' });
    });

    it('lacks a column without a name, also when another one has that name', async () => {
      expect(await decode(contextOf({}), { id: 'created_at', tags: 'tags' })).toEqual({
        created_at: 'd:1',
        tags: ['d:a', 'd:b'],
      });
    });

    it('has the columns that the driver gave when the statement declares none', async () => {
      const undeclared = contextOf({
        aliases: undefined,
        codecs: new Map(),
        manyAliases: new Set(),
      });

      expect(await decode({ ...undeclared, includeAliases: new Set() }, { id: 'key' })).toEqual({
        key: 1,
      });
    });

    it('reports the column, not the name, when it cannot be decoded', async () => {
      const context = contextOf({ codecs: new Map([['id', refuses]]) });

      await expect(decode(context, { id: 'key' })).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
        details: { table: 'users', column: 'id' },
      });
    });
  },
);

describe('queryNamed()', () => {
  const names = { id: 'key' };
  const call = { kind: 'test-call', contentHash: async () => 'hash' } as const;

  describe.each(answers)('on a handle, with a driver that answers %s', (answer) => {
    it.each(readers)('reads as query() does, but for the names: %s', async (_reader, read) => {
      for (const waiting of [false, true]) {
        for (const withoutOnRow of [false, true]) {
          const traces: (readonly string[])[] = [];
          for (const named of [false, true]) {
            const setup = queryRowsSetup({ answer, ids: [1, 2], waits: waiting, withoutOnRow });
            const handle = await startActivityOn(setup.runtime, call);
            const rows = named ? queryNamed(handle, setup.plan, names) : handle.query(setup.plan);

            expect(rows && (await read(rows as never))).toEqual(
              named ? [{ key: 1 }, { key: 2 }] : [{ id: 1 }, { id: 2 }],
            );
            traces.push(setup.trace);
          }
          expect(traces[1]).toEqual(traces[0]);
        }
      }
    });

    it('sends nothing before the first read, and refuses once the activity has ended', async () => {
      const setup = queryRowsSetup({ answer });
      const handle = await startActivityOn(setup.runtime, call);
      const rows = queryNamed(handle, setup.plan, names);
      await handle.end({ outcome: 'succeeded' });

      await expect(rows?.toArray()).rejects.toMatchObject({
        code: 'RUNTIME.ACTIVITY_NOT_ACCEPTING_CHILDREN',
      });
      expect(setup.trace).toEqual([]);
    });

    it('works in a transaction, and is refused once that has closed', async () => {
      const setup = queryRowsSetup({ answer, ids: [1] });
      const late = await withTransaction(setup.runtime, async (tx) => {
        const handle = await startActivityOn(tx, call);
        expect(await queryNamed(handle, setup.plan, names)).toEqual([{ key: 1 }]);
        return { rows: queryNamed(handle, setup.plan, names) };
      });

      await expect(late.rows?.toArray()).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_CLOSED',
      });
    });
  });

  it('leaves it to the caller when something wraps the query of a handle', async () => {
    const setup = queryRowsSetup();
    const wrap = <Handle extends ActivityHandle<'test-call'>>(handle: Handle) => {
      const query: RuntimeScope['query'] = (plan, options) => handle.query(plan, options);
      return [
        { ...handle, query },
        Object.assign(Object.create(handle), { query }),
        new Proxy(handle, {
          get: (target, key, receiver) =>
            key === 'query' ? query : Reflect.get(target, key, receiver),
        }),
      ];
    };
    const inRuntime = wrap(await startActivityOn(setup.runtime, call));
    const inTransaction = await withTransaction(setup.runtime, async (tx) =>
      wrap(await startActivityOn(tx, call)),
    );

    for (const target of [setup.runtime, ...inRuntime, ...inTransaction]) {
      expect(queryNamed(target, setup.plan, names)).toBeUndefined();
    }
  });

  it.each(['before', 'after'] as const)(
    'leaves it to the caller when somebody replaces how the class sends a query, %s its first call',
    async (when) => {
      const setup = queryRowsSetup({ ids: [1] });
      const patched = blindCast<
        {
          ea_queryAgainstQueryable(
            ...args: unknown[]
          ): AsyncIterableResult<Record<string, unknown>>;
        },
        'the method is protected, and a tracing tool replaces it all the same'
      >(SqlRuntimeBase.prototype);
      const original = patched.ea_queryAgainstQueryable;
      if (when === 'after') await startActivityOn(setup.runtime, call);
      const seen: unknown[] = [];
      const spy = vi.spyOn(patched, 'ea_queryAgainstQueryable').mockImplementation(function (
        this: unknown,
        ...args
      ) {
        return mapRows(original.apply(this, args), (row) => {
          seen.push(row);
          return row;
        });
      });
      onTestFinished(() => spy.mockRestore());
      const handle = await startActivityOn(setup.runtime, call);

      expect(queryNamed(handle, setup.plan, names)).toBeUndefined();
      expect(await handle.query(setup.plan)).toEqual([{ id: 1 }]);
      expect(seen).toEqual([{ id: 1 }]);
    },
  );

  describe('on a runtime that somebody else extends', () => {
    type Plan = Parameters<RuntimeScope['query']>[0];

    /** A runtime with the parts of `setup`'s and one change by its author. */
    const extended = (change: 'drops options' | 'reads the rows' | 'overrides the query') => {
      const setup = queryRowsSetup({ ids: [1] });
      const seen: unknown[] = [];
      class Extended extends SqlRuntimeBase {
        start() {
          const query = <Row>(plan: Plan, options: ActivityExecuteOptions) =>
            this.ea_queryAgainstQueryable<Row>(plan, setup.runtimeOptions.driver, options);
          const route: ActivityRoute = {
            scope: 'connection',
            parent: () => undefined,
            runtimeWork: true,
            query: <Row>(plan: Plan & { readonly _row?: Row }, options: ActivityExecuteOptions) => {
              const { activityParent, signal } = options;
              return change === 'reads the rows'
                ? mapRows(query<Row>(plan, options), (row) => {
                    seen.push(row);
                    return row;
                  })
                : query<Row>(plan, { activityParent, ...ifDefined('signal', signal) });
            },
            execute: () => expect.fail('no statement without rows is run'),
            preparedQuery: () => expect.fail('no prepared statement is run'),
            preparedExecute: () => expect.fail('no prepared statement is run'),
            transaction: () => expect.fail('no transaction is opened'),
          };
          return change === 'overrides the query'
            ? startActivityOn(this, call)
            : this.ea_startActivityOnRoute(route, call, undefined);
        }

        protected override ea_queryAgainstQueryable<Row>(
          plan: Plan,
          queryable: SqlQueryable,
          options?: ActivityExecuteOptions,
        ): AsyncIterableResult<Row> {
          if (change !== 'overrides the query') {
            return super.ea_queryAgainstQueryable<Row>(plan, queryable, options);
          }
          return super.ea_queryAgainstQueryable<Row>(plan, queryable, {
            ...ifDefined('activityParent', options?.activityParent),
          });
        }
      }
      return { ...setup, seen, runtime: new Extended(setup.runtimeOptions) };
    };

    it.each(['drops options', 'reads the rows', 'overrides the query'] as const)(
      'leaves it to the caller, whose query() still gives the rows by column: %s',
      async (change) => {
        const { runtime, plan, seen } = extended(change);
        const handle = await runtime.start();

        expect(queryNamed(handle, plan, names)).toBeUndefined();
        expect(await handle.query(plan)).toEqual([{ id: 1 }]);
        expect(seen).toEqual(change === 'reads the rows' ? [{ id: 1 }] : []);
      },
    );
  });
});
