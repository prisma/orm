import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import {
  type AnyQueryAst,
  SelectAst,
  type SqlDriver,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { createSqlExecutionStack } from '../src/sql-context';
import {
  createStubAdapter,
  createTestAdapterDescriptor,
  createTestContext,
  createTestContract,
  createTestRuntime,
  createTestTargetDescriptor,
} from './utils';

const contract = createTestContract({ targetFamily: 'sql', target: 'postgres' });
const read = (table: string) => SelectAst.from(TableSource.named(table));
const tableOf = (ast: AnyQueryAst) =>
  ast.kind === 'select' && ast.from?.kind === 'table-source' ? ast.from.name : undefined;

type Hooks = Omit<SqlMiddleware, 'name' | 'familyId'>;

/** Runs a query on `users` with these hooks. `madeFrom` lists the table of each tree passed to `optimizeAst`, and `lowered` the table of each tree that was rendered to SQL. */
async function sentBy(...hooks: readonly Hooks[]) {
  const madeFrom: unknown[] = [];
  const lowered: unknown[] = [];
  const stub = createStubAdapter();
  const adapter = {
    ...stub,
    lower: (...args: Parameters<typeof stub.lower>) => {
      lowered.push(tableOf(args[0]));
      return stub.lower(...args);
    },
  };
  const stack = createSqlExecutionStack({
    target: createTestTargetDescriptor(),
    adapter: createTestAdapterDescriptor(adapter),
  });
  const driver: SqlDriver = {
    query: async function* () {},
    execute: async () => ({ affectedRows: 0 }),
    connect: async () => undefined,
    acquireConnection: vi.fn(),
    close: async () => undefined,
  };
  const runtime = createTestRuntime({
    stackInstance: instantiateExecutionStack(stack),
    context: createTestContext(contract, adapter),
    driver,
    verifyContractSignature: false,
    middleware: hooks.map((hook, i) => ({ name: `test ${i}`, familyId: 'sql', ...hook })),
  });
  await runtime.query({
    ast: read('users'),
    params: [],
    meta: {
      target: contract.target,
      targetFamily: contract.targetFamily,
      storageHash: contract.storage.storageHash,
      lane: 'sql',
    },
    optimizeAst: (ast) => {
      madeFrom.push(tableOf(ast));
      return read('faster');
    },
  });
  return { madeFrom, lowered };
}

const rewriteTo = (table: string): Hooks => ({
  beforeCompile: async (draft) => ({ ...draft, ast: read(table) }),
});

describe('the optimized tree of a plan', () => {
  it('is made from the tree that the last beforeCompile returns, and is what a query sends', async () => {
    expect(await sentBy()).toEqual({ madeFrom: ['users'], lowered: ['faster'] });
    expect(await sentBy(rewriteTo('first'), rewriteTo('last'))).toEqual({
      madeFrom: ['last'],
      lowered: ['faster'],
    });
  });

  it.each<[string, Hooks]>([
    ['beforeEncode', { beforeEncode: async () => undefined }],
    ['intercept.onQuery', { intercept: { onQuery: async () => undefined } }],
    ['intercept.onExecute', { intercept: { onExecute: async () => undefined } }],
    ['onRow', { onRow: async () => undefined }],
  ])(
    'is not made where a middleware has %s, unless it says that it does not read the tree',
    async (_, hooks) => {
      expect(await sentBy(rewriteTo('last'), hooks)).toEqual({ madeFrom: [], lowered: ['last'] });
      expect(await sentBy(rewriteTo('last'), { ...hooks, readsSentAst: false })).toEqual({
        madeFrom: ['last'],
        lowered: ['faster'],
      });
      expect(await sentBy({ ...hooks, readsSentAst: false }, hooks)).toEqual({
        madeFrom: [],
        lowered: ['users'],
      });
    },
  );
});
