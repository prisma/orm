import {
  AsyncIterableResult,
  type RuntimeErrorEnvelope,
  type RuntimeExecuteOptions,
  type RuntimeStatementStats,
  runtimeError,
} from '@internal/framework-components/runtime';
import type { MongoQueryExecutor, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { isStructuredError } from '@internal/utils/structured-error';
import type { NestingLevel } from './mongo-nesting-level';
import {
  type MongoPreparedBridge,
  type MongoPreparedInternals,
  mongoPreparedExecute,
  mongoPreparedQuery,
} from './prepared/prepared-statement';

/** What the callback of {@link MongoRuntime.transaction} receives. Everything run through it belongs to the transaction, and so does a prepared statement that is run with it as the target. */
export interface MongoRuntimeTransactionContext extends MongoQueryExecutor {
  /** Whether the transaction has ended, also after a normal commit. It stays `false` after a failed statement, until the callback has returned or thrown. The ended transaction refuses every statement, and every result that has not been read, with `RUNTIME.TRANSACTION_CLOSED`. */
  readonly invalidated: boolean;
  query<Row>(plan: MongoQueryPlan<Row>, options?: RuntimeExecuteOptions): AsyncIterableResult<Row>;
  execute(plan: MongoQueryPlan, options?: RuntimeExecuteOptions): Promise<RuntimeStatementStats>;
  /**
   * Runs `fn` in an inner transaction, which is a part of this one. What `fn` sends on its context is stored when the outermost transaction commits. `fn` runs once.
   *
   * MongoDB cannot undo a part of a transaction. So when `fn` throws, or a statement in it fails, the whole transaction is rolled back, also when the error is caught: later statements reject with `DRIVER.TRANSACTION_ROLLED_BACK`, and the outermost call rejects.
   *
   * While `fn` runs, this transaction refuses other work with `RUNTIME.TRANSACTION_SUSPENDED`. Await the call before the callback returns: if `fn` is still running then, nothing is stored.
   */
  transaction<R>(fn: (tx: MongoRuntimeTransactionContext) => PromiseLike<R>): Promise<R>;
}

export type UncheckedTransactionContext = Pick<
  MongoRuntimeTransactionContext,
  'query' | 'execute' | 'transaction'
> &
  MongoPreparedBridge;

/** The rows of a statement in a transaction, refused once the transaction has ended: before the first read, when a row arrives, and before a loop reads on. */
async function* rowsWhileOpen<Row>(
  level: NestingLevel,
  rows: () => AsyncIterable<Row>,
): AsyncGenerator<Row, void, unknown> {
  level.assertAcceptsWork();
  for await (const row of rows()) {
    level.assertResultReadable();
    yield row;
    level.assertResultReadable();
  }
}

export function createTransactionContext(
  statements: UncheckedTransactionContext,
  level: NestingLevel,
): MongoRuntimeTransactionContext & MongoPreparedBridge {
  return {
    get invalidated() {
      return level.closed;
    },
    query<Row>(plan: MongoQueryPlan<Row>, options?: RuntimeExecuteOptions) {
      return new AsyncIterableResult(
        rowsWhileOpen(level, () => statements.query<Row>(plan, options)),
      );
    },
    async execute(plan: MongoQueryPlan, options?: RuntimeExecuteOptions) {
      level.assertAcceptsWork();
      return statements.execute(plan, options);
    },
    transaction: (fn) => statements.transaction(fn),
    [mongoPreparedQuery]<Row>(
      statement: MongoPreparedInternals,
      params: unknown,
      options?: RuntimeExecuteOptions,
    ) {
      return new AsyncIterableResult(
        rowsWhileOpen(level, () => statements[mongoPreparedQuery]<Row>(statement, params, options)),
      );
    },
    async [mongoPreparedExecute](
      statement: MongoPreparedInternals,
      params: unknown,
      options?: RuntimeExecuteOptions,
    ) {
      level.assertAcceptsWork();
      return statements[mongoPreparedExecute](statement, params, options);
    },
  };
}

/** A driver can reject with any value, also one that String() refuses, such as `Object.create(null)`. */
function textOf(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return 'a value that has no text';
  }
}

export function commitFailedError(commitError: unknown): RuntimeErrorEnvelope {
  const nothingStored =
    isStructuredError(commitError) && commitError.code === 'DRIVER.TRANSACTION_ROLLED_BACK';
  const reason = textOf(commitError);
  const message = nothingStored
    ? reason
    : `${reason.replace(/\.?$/, '.')} It is unknown whether the transaction was stored, so running it again can apply its changes twice. Check first whether its changes are in the database.`;
  return Object.assign(
    runtimeError('RUNTIME.TRANSACTION_COMMIT_FAILED', `Transaction commit failed: ${message}`, {
      commitError,
    }),
    { cause: commitError },
  );
}
