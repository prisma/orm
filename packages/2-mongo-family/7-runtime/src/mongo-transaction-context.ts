import {
  AsyncIterableResult,
  type RuntimeErrorEnvelope,
  type RuntimeExecuteOptions,
  type RuntimeStatementStats,
  runtimeError,
} from '@internal/framework-components/runtime';
import type { MongoLoweredDraft } from '@internal/mongo-lowering';
import { mongoInTransaction } from '@internal/mongo-query-ast/document-reads';
import type { MongoQueryExecutor, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import type { AnyMongoDmlWireCommand } from '@internal/mongo-wire';
import { assertNever } from '@internal/utils/invariant-error';
import { isStructuredError } from '@internal/utils/structured-error';
import {
  type MongoPreparedBridge,
  type MongoPreparedInternals,
  mongoPreparedExecute,
  mongoPreparedQuery,
} from './prepared/prepared-statement';

/** What the callback of {@link MongoRuntime.transaction} receives. Everything run through it, and every prepared handle given it as target, belongs to the transaction. */
export interface MongoRuntimeTransactionContext extends MongoQueryExecutor {
  /** Whether the transaction has ended. It then refuses every statement, and every further row of a read, with `RUNTIME.TRANSACTION_CLOSED`. */
  readonly invalidated: boolean;
  query<Row>(plan: MongoQueryPlan<Row>, options?: RuntimeExecuteOptions): AsyncIterableResult<Row>;
  execute(plan: MongoQueryPlan, options?: RuntimeExecuteOptions): Promise<RuntimeStatementStats>;
}

export type TransactionStatements = Pick<MongoRuntimeTransactionContext, 'query' | 'execute'> &
  MongoPreparedBridge;

/** An ad-hoc plan and a prepared statement have a draft's kind, a command that is ready to send a wire command's. */
type CommandKind = MongoLoweredDraft['kind'] | AnyMongoDmlWireCommand['kind'];

export interface TransactionGuard {
  readonly closed: boolean;
}

export function assertTransactionOpen(guard: TransactionGuard): void {
  if (guard.closed) {
    throw runtimeError(
      'RUNTIME.TRANSACTION_CLOSED',
      'Cannot use a transaction operation after the transaction has ended. Consume query results and await execute calls inside the transaction callback.',
      {},
    );
  }
}

/** Reads `rows`, and asks for each next row only while the transaction is open. The check and the request are one synchronous step, so no request reaches the driver after the commit. */
export async function* pullWhileOpen<Row>(
  guard: TransactionGuard,
  rows: () => AsyncIterable<Row>,
): AsyncGenerator<Row, void, unknown> {
  assertTransactionOpen(guard);
  for await (const row of rows()) {
    yield row;
    assertTransactionOpen(guard);
  }
}

/** Whether the command only reads. An aggregate that writes, with `$out` or `$merge`, is refused by the server in a transaction. */
export function isReadCommand(kind: CommandKind): boolean {
  switch (kind) {
    case 'aggregate':
    case 'rawAggregate':
      return true;
    case 'insertOne':
    case 'insertMany':
    case 'updateOne':
    case 'updateMany':
    case 'deleteOne':
    case 'deleteMany':
    case 'findOneAndUpdate':
    case 'findOneAndDelete':
    case 'rawInsertOne':
    case 'rawInsertMany':
    case 'rawUpdateOne':
    case 'rawUpdateMany':
    case 'rawDeleteOne':
    case 'rawDeleteMany':
    case 'rawFindOneAndUpdate':
    case 'rawFindOneAndDelete':
      return false;
    // v8 ignore next 2
    default:
      return assertNever(kind, `Unknown command kind: ${kind}`);
  }
}

/** The rows of a read end with the transaction. The result of a write that was sent is handed out also after the end, because a refusal would say that the write was not sent. */
async function* readWhileOpen<Row>(
  guard: TransactionGuard,
  commandKind: CommandKind,
  rows: () => AsyncIterable<Row>,
): AsyncGenerator<Row, void, unknown> {
  if (!isReadCommand(commandKind)) {
    assertTransactionOpen(guard);
    yield* rows();
    return;
  }
  for await (const row of pullWhileOpen(guard, rows)) {
    assertTransactionOpen(guard);
    yield row;
  }
}

export function createTransactionContext(
  statements: TransactionStatements,
  guard: TransactionGuard,
): MongoRuntimeTransactionContext & MongoPreparedBridge {
  const context: MongoRuntimeTransactionContext & MongoPreparedBridge = {
    get invalidated() {
      return guard.closed;
    },
    query<Row>(plan: MongoQueryPlan<Row>, options?: RuntimeExecuteOptions) {
      return new AsyncIterableResult(
        readWhileOpen(guard, plan.command.kind, () => statements.query<Row>(plan, options)),
      );
    },
    async execute(plan: MongoQueryPlan, options?: RuntimeExecuteOptions) {
      assertTransactionOpen(guard);
      return statements.execute(plan, options);
    },
    [mongoPreparedQuery]<Row>(
      statement: MongoPreparedInternals,
      params: unknown,
      options?: RuntimeExecuteOptions,
    ) {
      return new AsyncIterableResult(
        readWhileOpen(guard, statement.draft.kind, () =>
          statements[mongoPreparedQuery]<Row>(statement, params, options),
        ),
      );
    },
    async [mongoPreparedExecute](
      statement: MongoPreparedInternals,
      params: unknown,
      options?: RuntimeExecuteOptions,
    ) {
      assertTransactionOpen(guard);
      return statements[mongoPreparedExecute](statement, params, options);
    },
  };
  return Object.assign(context, { [mongoInTransaction]: true });
}

export function commitFailedError(commitError: unknown): RuntimeErrorEnvelope {
  const nothingStored =
    isStructuredError(commitError) && commitError.code === 'DRIVER.TRANSACTION_ROLLED_BACK';
  const reason = commitError instanceof Error ? commitError.message : String(commitError);
  const message = nothingStored
    ? reason
    : `${reason.replace(/\.?$/, '.')} The transaction may have been stored. Read the data before you run it again.`;
  return Object.assign(
    runtimeError('RUNTIME.TRANSACTION_COMMIT_FAILED', `Transaction commit failed: ${message}`, {
      commitError,
    }),
    { cause: commitError },
  );
}
