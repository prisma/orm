import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import { BufferedRows, RawQueryAst, type SqlQueryable } from '@internal/sql-relational-core/ast';
import type { AffectedCount } from '@internal/sql-relational-core/expression';
import { planFromAst } from '@internal/sql-relational-core/plan';
import { describe, expect, it, vi } from 'vitest';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { createSqlExecutionStack } from '../src/sql-context';
import { type TransactionContext, withTransaction } from '../src/sql-runtime';
import {
  createStubAdapter,
  createTestAdapterDescriptor,
  createTestContext,
  createTestContract,
  createTestRuntime,
  createTestTargetDescriptor,
} from './utils';

const contract = createTestContract({ storageHash: 'statement-order' });
const row = { id: { codecId: 'pg/int4@1', nullable: false } } as const;
const rowsPlan = planFromAst(RawQueryAst.rows(['select 1'], row), contract);
const countPlan = planFromAst<AffectedCount>(
  RawQueryAst.affectedCount(['delete from t']),
  contract,
);

async function setup(middleware: readonly SqlMiddleware[], answersAtOnce: boolean) {
  const sent: string[] = [];
  const answer = async function* () {
    sent.push('query');
    yield { id: 1 };
  };
  const answerAll = () => {
    sent.push('query');
    return Promise.resolve({ columns: ['id'], rows: [[1]] });
  };
  const queryable: SqlQueryable = {
    query: vi.fn().mockImplementation(answersAtOnce ? () => new BufferedRows(answerAll) : answer),
    async execute() {
      sent.push('execute');
      return { affectedRows: 0 };
    },
  };
  const resolved = vi.fn().mockResolvedValue(undefined);
  const transaction = { ...queryable, commit: resolved, rollback: resolved, savepoint: vi.fn() };
  const adapter = createStubAdapter();
  const stack = createSqlExecutionStack({
    target: createTestTargetDescriptor(),
    adapter: createTestAdapterDescriptor(adapter),
    extensions: [],
  });
  const runtime = createTestRuntime({
    stackInstance: instantiateExecutionStack(stack),
    context: createTestContext(contract, adapter),
    driver: {
      ...queryable,
      connect: resolved,
      close: resolved,
      acquireConnection: async () => ({
        ...queryable,
        beginTransaction: async () => transaction,
        release: resolved,
        destroy: resolved,
      }),
    },
    verifyContractSignature: false,
    middleware,
  });
  const preparedRows = await runtime.prepare({}, () => rowsPlan);
  const preparedCount = await runtime.prepare({}, () => countPlan);
  const ways: Record<string, (tx: TransactionContext) => readonly [query: Send, execute: Send]> = {
    built: (tx) => [() => tx.query(rowsPlan).toArray(), () => tx.execute(countPlan)],
    prepared: (tx) => [
      () => preparedRows.query(tx, {}).toArray(),
      () => preparedCount.execute(tx, {}),
    ],
  };
  return { runtime, sent, ways };
}

type Send = () => PromiseLike<unknown>;

const middlewares: ReadonlyArray<readonly [string, readonly SqlMiddleware[]]> = [
  ['no middleware', []],
  [
    'middleware on every hook',
    [
      {
        name: 'waits',
        familyId: 'sql',
        async activityStarted() {},
        async beforeEncode() {},
        async onRow() {},
        async activityEnded() {},
        intercept: { onQuery: async () => undefined, onExecute: async () => undefined },
      },
    ],
  ],
];

const answers: ReadonlyArray<readonly [string, answersAtOnce: boolean]> = [
  ['row by row', false],
  ['with every row at once', true],
];

describe.each(middlewares)('statements started together in a transaction, with %s', (_n, mw) => {
  describe.each(answers)('on a driver that answers %s', (_answer, answersAtOnce) => {
    it.each(['built', 'prepared'])('are sent in the order they start: %s', async (way) => {
      const orders: string[][] = [];
      for (const queryFirst of [true, false]) {
        const { runtime, sent, ways } = await setup(mw, answersAtOnce);
        await withTransaction(runtime, async (tx) => {
          const [query, execute] = ways[way]?.(tx) ?? [];
          const sends = queryFirst ? [query, execute] : [execute, query];
          await Promise.all(sends.map((send) => send?.()));
        });
        orders.push(sent);
      }

      expect(orders).toEqual([
        ['query', 'execute'],
        ['execute', 'query'],
      ]);
    });
  });
});
