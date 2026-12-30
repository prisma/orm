import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@internal/utils/structured-error';
import { Client, type ClientBase, type QueryConfig, type QueryResult } from 'pg';
import type Cursor from 'pg-cursor';
import {
  type BeginAndStatementQuery,
  createBeginAndStatementQuery,
  hasMethodsForBeginAndStatement,
} from './begin-and-statement-query';
import {
  CHECK_WHAT_THE_STATEMENT_STORED,
  CHECK_WHAT_THE_TRANSACTION_STORED,
  type DriverRuntimeError,
  driverError,
  notConnectedError,
  TAKE_ANOTHER_CONNECTION,
} from './driver-error';
import { isPostgresError } from './normalize-error';
import {
  destroySocket,
  hasConnected,
  hasEndedOrBroken,
  hasLostConnection,
  hasQueryOfPg,
  isIdle,
  mayHavePatchedQuery,
  pipelinesStatements,
} from './pg-client-state';
import { timedStatement } from './timed-statement';

const LONGEST_TIMER_MILLIS = 2 ** 31 - 1;

/**
 * What became of a `BEGIN` that the driver held back for the first statement.
 *
 * - `held`: it has not been sent.
 * - `sent`: it was sent, and nothing has gone wrong.
 * - `start-failed-nothing-stored`: the transaction can't be used, and nothing of it is stored.
 * - `start-failed-first-statement-may-be-stored`: the transaction can't be used, and the first statement may have run outside it.
 * - `dropped`: it will never be sent, because the transaction ended or its connection was released first.
 */
export type HeldBeginState =
  | 'held'
  | 'sent'
  | 'start-failed-nothing-stored'
  | 'start-failed-first-statement-may-be-stored'
  | 'dropped';

export interface HeldBegin {
  readonly sql: string;
  /** Called just before the `BEGIN` is sent. From then on, whoever gives up the client has to send a `ROLLBACK`. */
  readonly beforeSend: () => void;
  state: HeldBeginState;
}

/** The `BEGIN` that each client holds back, until just before it is sent. Everything that the driver sends goes through a function of this file, so that the `BEGIN` always goes first. */
const heldBegins = new WeakMap<ClientBase, HeldBegin>();

/**
 * Why a client can't be used any more. Such a client is closed instead of released, because a write on it could be lost, or be stored outside its transaction.
 *
 * - `may-hold-transaction`: the wait for a `BEGIN`, `COMMIT`, `ROLLBACK` or `ROLLBACK TO SAVEPOINT` ended without an answer, as when `query_timeout` passes, or the server refused the `ROLLBACK`, as when a cancel request arrives late. The transaction may still be open.
 * - `begin-failed`: `beginTransaction()` had already returned the transaction when its `BEGIN` failed.
 * - `unexpected-answers`: the client got answers to a `BEGIN` and its first statement that PostgreSQL would not give.
 */
type UnusableReason = 'may-hold-transaction' | 'begin-failed' | 'unexpected-answers';

/** A client is added while its query lock is held, so a statement that waits for the lock is refused, too. */
const unusableClients = new WeakMap<ClientBase, UnusableReason>();

interface UnansweredStart {
  readonly heldBegin: HeldBegin;
  /** pg still passes to it the answers that come after the wait has ended. */
  readonly query: BeginAndStatementQuery;
}

/** Clients that sent a `BEGIN` and its first statement in one message, and on which the wait ended before the last answer. Only a `ROLLBACK` may follow, because the server may still refuse the `BEGIN`, and another statement would then run outside the transaction. When the `ROLLBACK` succeeds and the late answers are the expected ones, the client can be used again. When a `BEGIN` that was sent separately gets no answer, the client is closed instead. Doing the same for these clients would cost a connection each time a first statement is slow. */
const unansweredStarts = new WeakMap<ClientBase, UnansweredStart>();

/** False also for a client whose first statement timed out before all its answers came. That one is in `unansweredStarts`, and a successful `ROLLBACK` can make it usable again. */
export function isMarkedUnusable(client: ClientBase): boolean {
  return unusableClients.has(client);
}

/** Whether the next caller can use the client. If not, it has to be closed. */
export function canBeReleased(client: ClientBase): boolean {
  return !isMarkedUnusable(client) && !unansweredStarts.has(client);
}

/** The error for a statement on a client that takes none. It says why, and what to do instead, with `next` as the last step. */
export function clientUnusableError(
  client: ClientBase,
  message: string,
  next: NextAction,
): DriverRuntimeError {
  const reason = unansweredStarts.has(client)
    ? 'may-hold-transaction'
    : unusableClients.get(client);
  switch (reason) {
    case 'may-hold-transaction':
      return notConnectedError(
        message,
        'The server did not confirm the start or the end of a transaction on this connection, so the transaction may still be open. If it was a COMMIT that got no answer, its work may be stored.',
        [CHECK_WHAT_THE_TRANSACTION_STORED, next],
      );
    case 'unexpected-answers':
      return notConnectedError(
        message,
        'The driver got unexpected answers when it started the last transaction on this connection. The first statement of that transaction may have been stored, although the transaction failed.',
        [CHECK_WHAT_THE_TRANSACTION_STORED, next],
      );
    case 'begin-failed':
      return notConnectedError(
        message,
        'The BEGIN of the last transaction on this connection failed, so the transaction did not start, and nothing of it is stored.',
        [next],
      );
    case undefined:
      return notConnectedError(
        message,
        'The connection was lost, closed or given up by a driver.',
        [next],
      );
  }
}

export function assertClientUsable(client: ClientBase): void {
  if (hasLostConnection(client) || isMarkedUnusable(client)) throw noLongerUsableError(client);
}

function noLongerUsableError(client: ClientBase): Error {
  return clientUnusableError(
    client,
    'Postgres connection is no longer usable.',
    TAKE_ANOTHER_CONNECTION,
  );
}

/** Whether the server may still run a statement that failed with `error`. The server has not answered it, and the client is still connected. */
function mayStillRun(client: ClientBase, error: unknown): boolean {
  return !isPostgresError(error) && !hasEndedOrBroken(client);
}

/** Whether a `BEGIN` and a statement can go to the client in one message, as one query object of ours. Only pg's own code may stand between the driver and the connection: a wrapper around `query()` could send the statement without the `BEGIN`, and a write would then be stored in part. It is asked each time, because somebody can put a wrapper there later. pg's native client, a client of another copy of pg, a stand-in for pg and a client in pipeline mode don't take such an object. */
function canJoinBegin(client: ClientBase): boolean {
  return (
    client instanceof Client &&
    hasConnected(client) &&
    !pipelinesStatements(client) &&
    hasQueryOfPg(client) &&
    !mayHavePatchedQuery(client) &&
    hasMethodsForBeginAndStatement(client) &&
    !unansweredStarts.has(client)
  );
}

/** Whether the client can hold a `BEGIN` back until its next statement. It can hold only one. */
export function canHoldBegin(client: ClientBase): boolean {
  return !heldBegins.has(client) && canJoinBegin(client);
}

export function holdBegin(client: ClientBase, sql: string, beforeSend: () => void): HeldBegin {
  const heldBegin: HeldBegin = { sql, beforeSend, state: 'held' };
  heldBegins.set(client, heldBegin);
  return heldBegin;
}

/** Makes sure that a `BEGIN` held back on the client is never sent, and returns whether there was one. */
export function dropHeldBegin(client: ClientBase): boolean {
  const heldBegin = heldBegins.get(client);
  if (heldBegin !== undefined) heldBegin.state = 'dropped';
  return heldBegins.delete(client);
}

function markBeginSent(client: ClientBase, heldBegin: HeldBegin): void {
  heldBegins.delete(client);
  heldBegin.state = 'sent';
  heldBegin.beforeSend();
}

function markBeginFailed(client: ClientBase, heldBegin: HeldBegin, reason: UnusableReason): void {
  heldBegin.state =
    reason === 'unexpected-answers'
      ? 'start-failed-first-statement-may-be-stored'
      : 'start-failed-nothing-stored';
  unusableClients.set(client, reason);
}

/** Sends a `BEGIN` separately. If the client still holds back the `BEGIN` of another transaction on it, that one is sent first, so that it is not lost. */
export async function sendBegin(client: ClientBase, sql: string): Promise<void> {
  if (hasUnfinishedStart(client)) await sendHeldBegin(client);
  try {
    await client.query(sql);
  } catch (error) {
    if (mayStillRun(client, error)) unusableClients.set(client, 'may-hold-transaction');
    throw error;
  }
}

/** Sends a `COMMIT`, a `ROLLBACK` or a `ROLLBACK TO SAVEPOINT`. */
export async function sendCommitOrRollback(client: ClientBase, sql: string): Promise<QueryResult> {
  const unansweredStart = unansweredStarts.get(client);
  if (unansweredStart !== undefined) {
    if (sql !== 'ROLLBACK') throw noLongerUsableError(client);
    unansweredStarts.delete(client);
    return rollBackUnanswered(client, unansweredStart);
  }
  try {
    return await sendSeparatelyFromBegin(client, sql);
  } catch (error) {
    const refusedRollback = sql === 'ROLLBACK' && isPostgresError(error);
    if (refusedRollback || mayStillRun(client, error))
      unusableClients.set(client, 'may-hold-transaction');
    throw error;
  }
}

/** Sends the `ROLLBACK` when the wait for a `BEGIN` and its first statement has ended before the last answer. pg sends it only after the server has finished those two, so once it is answered, all answers to them have come. */
async function rollBackUnanswered(
  client: ClientBase,
  { heldBegin, query }: UnansweredStart,
): Promise<QueryResult> {
  let result: QueryResult | undefined;
  let failure: unknown;
  try {
    result = await client.query('ROLLBACK');
  } catch (error) {
    failure = error;
  }
  const { seenAnswers } = query;
  const rolledBack = result?.command === 'ROLLBACK';
  if (result !== undefined && rolledBack && seenAnswers === 'expected') return result;
  if (seenAnswers === 'unexpected' || (rolledBack && seenAnswers === 'incomplete')) {
    throw closeAfterUnexpectedAnswers(
      client,
      heldBegin,
      unexpectedAnswersError(query.beginConfirmed, failure),
    );
  }
  if (query.beginConfirmed) unusableClients.set(client, 'may-hold-transaction');
  else markBeginFailed(client, heldBegin, 'may-hold-transaction');
  if (failure !== undefined) throw failure;
  // pg took another answer for the one to the ROLLBACK.
  destroySocket(client);
  throw clientUnusableError(
    client,
    'The server did not confirm the ROLLBACK.',
    TAKE_ANOTHER_CONNECTION,
  );
}

/** Whether the client still holds a `BEGIN` back, or has sent one with a statement and not yet received all the answers. */
function hasUnfinishedStart(client: ClientBase): boolean {
  return heldBegins.has(client) || unansweredStarts.has(client);
}

async function sendHeldBegin(client: ClientBase): Promise<void> {
  if (unansweredStarts.has(client)) throw noLongerUsableError(client);
  const heldBegin = heldBegins.get(client);
  if (heldBegin === undefined) return;
  markBeginSent(client, heldBegin);
  try {
    await client.query(heldBegin.sql);
  } catch (error) {
    markBeginFailed(
      client,
      heldBegin,
      mayStillRun(client, error) ? 'may-hold-transaction' : 'begin-failed',
    );
    throw error;
  }
  // The client may have been given up during the wait for the BEGIN. A ROLLBACK was then sent, and a statement sent now would run after it, outside the transaction.
  assertClientUsable(client);
}

/** Sends a statement in a message of its own. When the client holds a `BEGIN` back, that goes first, also in a message of its own. */
export async function sendSeparatelyFromBegin(
  client: ClientBase,
  statement: string | QueryConfig,
): Promise<QueryResult> {
  if (hasUnfinishedStart(client)) await sendHeldBegin(client);
  return client.query(statement);
}

/** Gives the client a cursor to open. When the client holds a `BEGIN` back, that goes first. What the client answered is wrapped in an object, because it may be a promise, which `async` would await. */
export async function sendCursor(
  client: ClientBase,
  cursor: Cursor<Record<string, unknown>>,
): Promise<{ readonly answer: unknown }> {
  if (hasUnfinishedStart(client)) await sendHeldBegin(client);
  return { answer: client.query(cursor) };
}

/** Sends a statement. When the client holds a `BEGIN` back, both go in one message if the statement allows it, and otherwise one after the other. */
export function sendStatement(client: ClientBase, config: QueryConfig): Promise<QueryResult> {
  if (!hasUnfinishedStart(client)) return client.query(config);
  const heldBegin = heldBegins.get(client);
  const { name, values } = config;
  // An idle client sends a query at once, so `sendJoined` can tell whether pg sent ours. A named statement needs pg's own bookkeeping. Without parameters, the text may hold several statements, which PostgreSQL takes only as a simple query.
  if (
    heldBegin === undefined ||
    !canJoinBegin(client) ||
    !isIdle(client) ||
    name ||
    values === undefined ||
    values.length === 0
  ) {
    return sendSeparatelyFromBegin(client, config);
  }
  return sendJoined(client, heldBegin, config);
}

export function isUnexpectedAnswersError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === 'DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT'
  );
}

function unexpectedAnswersError(beginConfirmed: boolean, cause?: unknown): Error {
  return unprovenStartError(
    beginConfirmed
      ? 'The driver sent BEGIN and a statement together, and got either no answer to the statement or more answers than expected. The statement may have been stored.'
      : 'The driver sent BEGIN and a statement together, and the server did not confirm the BEGIN. The statement may have been stored outside a transaction.',
    'Either a connection pooler between the driver and the server dropped an answer, or the installed version of pg sends BEGIN and the first statement as separate messages, which the driver does not expect.',
    cause,
  );
}

function copiedQueryError(): Error {
  return unprovenStartError(
    'The driver gave pg a query with BEGIN and a statement, and pg did not send it. Something may have sent a copy without the BEGIN, so the statement may have been stored outside a transaction.',
    'Code in this process changes how pg sends queries, in a way that the driver does not recognize as a patch of pg.',
  );
}

function unprovenStartError(message: string, why: string, cause?: unknown): Error {
  return Object.assign(
    driverError(
      'DRIVER.UNEXPECTED_ANSWERS_TO_BEGIN_AND_STATEMENT',
      `${message} The Postgres driver closed the connection.`,
    ),
    {
      why,
      nextActions: [
        CHECK_WHAT_THE_STATEMENT_STORED,
        {
          kind: 'edit-file' as const,
          label:
            "Until the cause is fixed, make the driver send BEGIN in a separate message. To do so, create the pg Pool yourself, add pool.on('connect', (client) => { client.query = client.query.bind(client); }), and pass that pool to the Prisma client. This does not change what query() does, but the driver sends BEGIN separately whenever query() is not the original method of pg.",
        },
      ],
      ...ifDefined('cause', cause),
    },
  );
}

/** Closes the connection, also of a client that the application supplied, because pg may give each answer still to come to the wrong statement. Returns `error`, for the caller to throw. */
function closeAfterUnexpectedAnswers(
  client: ClientBase,
  heldBegin: HeldBegin,
  error: Error,
): Error {
  markBeginFailed(client, heldBegin, 'unexpected-answers');
  destroySocket(client);
  return error;
}

/** Sends the held `BEGIN` and the statement in one message. The write counts as done only when our query object itself has seen the answers to both. */
async function sendJoined(
  client: ClientBase,
  heldBegin: HeldBegin,
  config: QueryConfig,
): Promise<QueryResult> {
  const query = createBeginAndStatementQuery(heldBegin.sql, config);
  markBeginSent(client, heldBegin);
  const answer = query.runOn(client);
  if (!query.submitted && !hasEndedOrBroken(client)) {
    void answer.catch(() => undefined);
    throw closeAfterUnexpectedAnswers(client, heldBegin, copiedQueryError());
  }
  let result: QueryResult;
  try {
    result = await answer;
  } catch (error) {
    if (query.seenAnswers === 'unexpected') {
      throw closeAfterUnexpectedAnswers(
        client,
        heldBegin,
        isPostgresError(error) ? error : unexpectedAnswersError(query.beginConfirmed, error),
      );
    }
    if (query.seenAnswers === 'incomplete' && mayStillRun(client, error)) {
      unansweredStarts.set(client, { heldBegin, query });
    } else if (!query.beginConfirmed) {
      markBeginFailed(client, heldBegin, 'begin-failed');
    }
    throw error;
  }
  if (query.seenAnswers !== 'expected') {
    throw closeAfterUnexpectedAnswers(
      client,
      heldBegin,
      unexpectedAnswersError(query.beginConfirmed),
    );
  }
  return result;
}

/** Sends a `ROLLBACK` behind whatever the client still runs, for a client that the driver gives up. It has no time limit, because pg drops a statement whose time is over before it was sent. */
export function rollBackWithoutWaiting(client: ClientBase): void {
  const rollBack = async () => {
    await client.query(timedStatement({ text: 'ROLLBACK' }, LONGEST_TIMER_MILLIS));
  };
  void rollBack().catch(() => undefined);
}
