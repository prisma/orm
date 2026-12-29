import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import {
  ColumnRef,
  type ContractCodecRegistry,
  ProjectionItem,
  SelectAst,
  type SqlCodecCallContext,
  type SqlDriver,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { sharedColumns } from '@internal/sql-relational-core/family-wiring';
import { planFromAst } from '@internal/sql-relational-core/plan';
import { describe, expect, it, vi } from 'vitest';
import { RowDecoding, sqlNativeArrayListDecoder } from '../src/codecs/decoding';
import { createSqlExecutionStack } from '../src/sql-context';
import { directTestCodec } from './test-codec';
import {
  createStubAdapter,
  createTestAdapterDescriptor,
  createTestContext,
  createTestContract,
  createTestRuntime,
  createTestTargetDescriptor,
} from './utils';

const contract = createTestContract({ storageHash: 'row-decoding' });

const columns = ['id', 'email'].map((name) => ProjectionItem.of(name, ColumnRef.of('users', name)));
const select = (projection: ReadonlyArray<ProjectionItem>) =>
  SelectAst.from(TableSource.named('users')).withProjection(projection);
const answer = ['id', 'email'];
const names = { id: 'key', email: 'mail' };

function decoders(projection: ReadonlyArray<ProjectionItem>, codecs?: ContractCodecRegistry) {
  const decoding = new RowDecoding(codecs);
  return (
    fields: readonly string[],
    given?: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ) =>
    decoding.valuesDecoder(
      fields,
      decoding.contextOf(select(projection)),
      signal === undefined ? {} : { signal },
      sqlNativeArrayListDecoder,
      given,
    );
}

/** Reads a list with one codec that writes down the contexts it gets. */
function codecThatSeesContexts(projection: ReadonlyArray<ProjectionItem>) {
  const seen: SqlCodecCallContext[] = [];
  const lookedUp: string[] = [];
  const codec = directTestCodec('test/seen@1', {
    fromWire: (value: unknown, ctx: SqlCodecCallContext) => {
      seen.push(ctx);
      return value;
    },
  });
  const codecs = {
    forCodecRef: (ref: { readonly codecId: string }) => {
      lookedUp.push(ref.codecId);
      return codec;
    },
  } as unknown as ContractCodecRegistry;
  return { decoderFor: decoders(projection, codecs), seen, lookedUp };
}

describe('the decoder of a list of columns that queries share', () => {
  const withCodec = columns.map((item) =>
    ProjectionItem.of(item.alias, item.expr, { codecId: 'test/seen@1' }),
  );

  it('looks up the codecs once for all queries', () => {
    const { decoderFor, lookedUp } = codecThatSeesContexts(sharedColumns(withCodec));

    decoderFor(answer, names);
    expect(decoderFor([...answer], names)([1, 'a@example.com'])).toEqual({
      key: 1,
      mail: 'a@example.com',
    });

    expect(lookedUp).toHaveLength(2);
  });

  it('works out where each column is only for the first query with the same answer', () => {
    let looks = 0;
    const counted = new Proxy(names, {
      get: (target, key) => {
        looks++;
        return Reflect.get(target, key);
      },
      getOwnPropertyDescriptor: (target, key) => {
        looks++;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const decoderFor = decoders(sharedColumns(columns));
    decoderFor(answer, counted);
    const first = looks;

    expect(decoderFor([...answer], counted)([1, 'a'])).toEqual({ key: 1, mail: 'a' });
    expect(first).toBeGreaterThan(0);
    expect(looks).toBe(first);
  });

  it('gives a codec one context per column in each call, and never that of another call', () => {
    const { decoderFor, seen } = codecThatSeesContexts(sharedColumns(withCodec));
    const { signal } = new AbortController();
    const [first, second, aborting] = [
      decoderFor(answer, names),
      decoderFor(answer, names),
      decoderFor(answer, names, signal),
    ];
    for (const decode of [first, second, first, aborting]) decode?.([1, 'a']);
    const ids = seen.filter((ctx) => ctx.column?.name === 'id');

    expect(ids).toHaveLength(4);
    expect(ids[2]).toBe(ids[0]);
    expect(new Set(ids).size).toBe(3);
    expect(new Set(ids.map((ctx) => ctx.column)).size).toBe(3);
    expect(ids.map((ctx) => ctx.signal)).toEqual([undefined, undefined, undefined, signal]);
  });

  it('is made again when the server answers with other columns', () => {
    const decoderFor = decoders(sharedColumns(columns));

    expect(decoderFor(answer)([1, 'a'])).toEqual({ id: 1, email: 'a' });
    expect(decoderFor(['email', 'id'])(['a', 1])).toEqual({ id: 1, email: 'a' });
    expect(() => decoderFor(['id'])([1])).toThrow('Row missing projection alias "email"');
    expect(decoderFor(answer)([1, 'a'])).toEqual({ id: 1, email: 'a' });
  });

  it('is made again for other names', () => {
    const decoderFor = decoders(sharedColumns(columns));

    expect(decoderFor(answer, names)([1, 'a'])).toEqual({ key: 1, mail: 'a' });
    expect(decoderFor(answer)([1, 'a'])).toEqual({ id: 1, email: 'a' });
  });

  it('does not take over that an earlier call was aborted', () => {
    const decoderFor = decoders(sharedColumns(columns));
    const abortable = decoderFor(answer, names, AbortSignal.abort());

    expect(() => abortable([1, 'a'])).toThrow('aborted');
    expect(decoderFor(answer, names)([1, 'a'])).toEqual({ key: 1, mail: 'a' });
  });
});

it('the codecs of any other list are looked up for each query', () => {
  const { decoderFor, lookedUp } = codecThatSeesContexts([
    ProjectionItem.of('id', ColumnRef.of('users', 'id'), { codecId: 'test/seen@1' }),
  ]);
  decoderFor(['id']);
  decoderFor(['id']);

  expect(lookedUp).toHaveLength(2);
});

it.each([
  ['once for reads of columns that queries share', sharedColumns, 2],
  ['for each read of any other columns', (items: readonly ProjectionItem[]) => items, 4],
] as const)('the runtime looks up the codecs %s', async (_name, listOf, lookups) => {
  const stub = createStubAdapter();
  const adapter = {
    ...stub,
    __codecs: [...stub.__codecs, directTestCodec('test/seen@1', { fromWire: (value) => value })],
  };
  const context = createTestContext(contract, adapter);
  const forCodecRef = vi.fn(context.contractCodecs.forCodecRef.bind(context.contractCodecs));
  const stack = createSqlExecutionStack({
    target: createTestTargetDescriptor(),
    adapter: createTestAdapterDescriptor(adapter),
    extensions: [],
  });
  const driver = {
    connect: async () => undefined,
    close: async () => undefined,
    queryAll: async () => ({ columns: answer, rows: [[1, 'a']] }),
  } as unknown as SqlDriver;
  const runtime = createTestRuntime({
    stackInstance: instantiateExecutionStack(stack),
    context: { ...context, contractCodecs: { ...context.contractCodecs, forCodecRef } },
    driver,
    verifyContractSignature: false,
  });
  const list = listOf(
    columns.map(({ alias, expr }) => ProjectionItem.of(alias, expr, { codecId: 'test/seen@1' })),
  );

  for (let read = 0; read < 2; read++) {
    const rows = await runtime.query(planFromAst(select(list), contract));
    expect(rows).toEqual([{ id: 1, email: 'a' }]);
  }

  expect(forCodecRef.mock.calls.filter(([ref]) => ref.codecId === 'test/seen@1')).toHaveLength(
    lookups,
  );
});
