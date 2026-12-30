import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@internal/utils/structured-error';
import { Client, type ClientBase, type QueryConfig, type QueryResult } from 'pg';
import type Cursor from 'pg-cursor';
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
  hasPatchedQuery,
  pipelinesStatements,
} from './pg-client-state';
import {
  createQueryAfterBegin,
  type QueryAfterBegin,
  takesQueryAfterBegin,
} from './query-after-begin';
import { timedStatement } from './timed-statement';

const LONGEST_TIMER_MILLIS = 2 ** 31 - 1;

/**
 * What became of a `BEGIN` the driver held back.
 *
 * - `held`: nothing was sent.
 * - `sent`: it is on its way, or the server has it.
 * - `failed`: the transaction did not start, or nobody can say whether it did, so the connection must be closed. Nothing of it is stored.
 * - `unconfirmed`: the same, but the answers of the server leave open whether the first statement ran inside the transaction, so it may be stored.
 * - `dropped`: it will never be sent, because the transaction ended or its connection was released first.
 */
export type HeldBeginState = 'held' | 'sent' | 'failed' | 'unconfirmed' | 'dropped';

export interface HeldBegin {
  readonly state: HeldBeginState;
}

interface UnsentBegin {
  readonly sql: string;
  /** Called before the `BEGIN` goes to pg, so that whoever gives up the client meanwhile knows that it needs a `ROLLBACK`. */
  readonly onSent: () => void;
  state: HeldBeginState;
}

/** The `BEGIN` of each client that has not been sent yet. It is taken out just before it goes to pg. No byte goes to such a client unless the `BEGIN` goes first, so every statement of the driver is sent by a function of this file. */
const unsentBegins = new WeakMap<ClientBase, UnsentBegin>();

/**
 * Why a client takes no more statements.
 *
 * - `unanswered`: the server did not confirm the start or the end of a transaction.
 * - `not-started`: the `BEGIN` of a transaction that a caller holds failed.
 * - `unconfirmed`: a `BEGIN` and its first statement were not answered as they should be.
 */
type UnsafeReason = 'unanswered' | 'not-started' | 'unconfirmed';

/** Clients on which the server may hold a transaction open that nobody will end, because the wait for a `BEGIN`, `COMMIT`, `ROLLBACK` or `ROLLBACK TO SAVEPOINT` ended without an answer, as when `query_timeout` passes, or because the server refused the `ROLLBACK`, as when a late cancel hits it. pg may not even have sent it: it drops a statement that times out while an earlier one still runs. Also clients on which a transaction that a caller holds did not start, because its held `BEGIN` failed. A write on such a client would be reported as done and never be stored, or be stored outside its transaction, so the client takes no more statements and is closed instead of released. The caller of a function here holds the client's query lock, so a statement that waits for the lock already finds the client marked. */
const unsafeClients = new WeakMap<ClientBase, UnsafeReason>();

interface UnansweredStart {
  readonly unsent: UnsentBegin;
  /** pg still gives it the answers that come after the wait has ended. */
  readonly query: QueryAfterBegin;
}

/** Clients on which the wait for a `BEGIN` and its first statement ended before the last answer. The server may still refuse the `BEGIN`, and a further statement would then run outside the transaction, so only a `ROLLBACK` can follow. Once the server has answered both as it should, no transaction is open and the client can be used again. A lone `BEGIN` without an answer closes the client instead; here that would close it whenever a first statement is slow. */
const unansweredStarts = new WeakMap<ClientBase, UnansweredStart>();

export function isUnsafe(client: ClientBase): boolean {
  return unsafeClients.has(client);
}

/** Whether the client can't go to another caller. */
export function mustBeClosed(client: ClientBase): boolean {
  return isUnsafe(client) || unansweredStarts.has(client);
}

/** Says why no statement can be sent on a client, and what to do instead, with `next` as the last step. */
export function clientRefusedError(
  client: ClientBase,
  message: string,
  next: NextAction,
): DriverRuntimeError {
  const reason = unansweredStarts.has(client) ? 'unanswered' : unsafeClients.get(client);
  switch (reason) {
    case 'unanswered':
      return notConnectedError(
        message,
        'The server did not confirm the start or the end of a transaction on this connection, so the transaction may still be open. If it was a COMMIT that got no answer, its work may be stored.',
        [CHECK_WHAT_THE_TRANSACTION_STORED, next],
      );
    case 'unconfirmed':
      return notConnectedError(
        message,
        'The start of the last transaction on this connection was not confirmed as it should be, so its first statement may be stored without the others.',
        [CHECK_WHAT_THE_TRANSACTION_STORED, next],
      );
    case 'not-started':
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
  if (hasLostConnection(client) || isUnsafe(client)) throw noLongerUsable(client);
}

function noLongerUsable(client: ClientBase): Error {
  return clientRefusedError(
    client,
    'Postgres connection is no longer usable.',
    TAKE_ANOTHER_CONNECTION,
  );
}

/** Whether `error` ended the wait for a statement that the server may still run. A client that a driver gave up can still be connected, when the application supplied it. */
function leftUnanswered(client: ClientBase, error: unknown): boolean {
  return !isPostgresError(error) && !hasEndedOrBroken(client);
}

/** Whether the client can take a `BEGIN` together with a statement. They go to it as a query object of ours, and only when no code but pg's own stands between the driver and the socket: whatever wraps `query()` could send the statement without the `BEGIN`, and a write would then be stored in part. Asked before each use and never remembered, because a patch can come later. pg's native client, one of another copy of pg, a stand-in, a client in pipeline mode and a pg without the methods it needs don't take such an object. */
function takesBeginWithStatement(client: ClientBase): boolean {
  return (
    client instanceof Client &&
    hasConnected(client) &&
    !pipelinesStatements(client) &&
    !hasPatchedQuery(client) &&
    takesQueryAfterBegin(client) &&
    !unansweredStarts.has(client)
  );
}

/** Whether a `BEGIN` can wait for the client's next statement. A second one can't, because it would take the place of the first. */
export function canHoldBegin(client: ClientBase): boolean {
  return !unsentBegins.has(client) && takesBeginWithStatement(client);
}

/** Holds `sql`, a `BEGIN`, back until the client's next statement. */
export function holdBegin(client: ClientBase, sql: string, onSent: () => void): HeldBegin {
  const unsent: UnsentBegin = { sql, onSent, state: 'held' };
  unsentBegins.set(client, unsent);
  return unsent;
}

/** Makes sure that a `BEGIN` held back on the client is never sent, and returns whether there was one. */
export function dropHeldBegin(client: ClientBase): boolean {
  const unsent = unsentBegins.get(client);
  if (unsent !== undefined) unsent.state = 'dropped';
  return unsentBegins.delete(client);
}

function markSent(client: ClientBase, unsent: UnsentBegin): void {
  unsentBegins.delete(client);
  unsent.state = 'sent';
  unsent.onSent();
}

function markFailed(client: ClientBase, unsent: UnsentBegin, reason: UnsafeReason): void {
  unsent.state = reason === 'unconfirmed' ? 'unconfirmed' : 'failed';
  unsafeClients.set(client, reason);
}

/** Sends a `BEGIN` by itself. */
export async function sendBegin(client: ClientBase, sql: string): Promise<void> {
  if (isInHeldStart(client)) await sendHeldBegin(client);
  try {
    await client.query(sql);
  } catch (error) {
    if (leftUnanswered(client, error)) unsafeClients.set(client, 'unanswered');
    throw error;
  }
}

/** Sends a statement that ends a transaction, or that undoes a part of one. */
export async function sendTransactionStatement(
  client: ClientBase,
  sql: string,
): Promise<QueryResult> {
  const unansweredStart = unansweredStarts.get(client);
  if (unansweredStart !== undefined) {
    if (sql !== 'ROLLBACK') throw noLongerUsable(client);
    unansweredStarts.delete(client);
    return rollBackUnanswered(client, unansweredStart);
  }
  try {
    return await sendAlone(client, sql);
  } catch (error) {
    const refusedRollback = sql === 'ROLLBACK' && isPostgresError(error);
    if (refusedRollback || leftUnanswered(client, error)) unsafeClients.set(client, 'unanswered');
    throw error;
  }
}

/** Sends the `ROLLBACK` after a `BEGIN` and a first statement for whose answers nobody waits anymore. pg sends it only when the server is done with them, so when it was answered, their answers have come, too. */
async function rollBackUnanswered(
  client: ClientBase,
  { unsent, query }: UnansweredStart,
): Promise<QueryResult> {
  let result: QueryResult | undefined;
  let failure: unknown;
  try {
    result = await client.query('ROLLBACK');
  } catch (error) {
    failure = error;
  }
  if (query.contradicted) {
    throw closeContradicted(client, unsent, startUnconfirmed(query.beginAnswered, failure));
  }
  if (result?.command === 'ROLLBACK') return result;
  markUnusable(client, unsent, query, 'unanswered');
  if (failure !== undefined) throw failure;
  // pg took another answer for the one to the ROLLBACK.
  destroySocket(client);
  throw clientRefusedError(
    client,
    'The server did not confirm the ROLLBACK.',
    TAKE_ANOTHER_CONNECTION,
  );
}

/** Records that a connection can't be used any more, whose first statement ran inside the transaction or not at all. */
function markUnusable(
  client: ClientBase,
  unsent: UnsentBegin,
  { beginAnswered }: QueryAfterBegin,
  reason: UnsafeReason,
): void {
  if (beginAnswered) unsafeClients.set(client, reason);
  else markFailed(client, unsent, reason);
}

/** Whether something has to happen before a statement can go to the client. */
function isInHeldStart(client: ClientBase): boolean {
  return unsentBegins.has(client) || unansweredStarts.has(client);
}

async function sendHeldBegin(client: ClientBase): Promise<void> {
  if (unansweredStarts.has(client)) throw noLongerUsable(client);
  const unsent = unsentBegins.get(client);
  if (unsent === undefined) return;
  markSent(client, unsent);
  try {
    await client.query(unsent.sql);
  } catch (error) {
    markFailed(client, unsent, leftUnanswered(client, error) ? 'unanswered' : 'not-started');
    throw error;
  }
  // Whoever gave the client up meanwhile has sent a ROLLBACK, behind which the statement would run outside the transaction.
  assertClientUsable(client);
}

/** Sends a statement, after a `BEGIN` that has not been sent yet when there is one. */
export async function sendAlone(
  client: ClientBase,
  statement: string | QueryConfig,
): Promise<QueryResult> {
  if (isInHeldStart(client)) await sendHeldBegin(client);
  return client.query(statement);
}

/** Gives the client a cursor to open, after a `BEGIN` that has not been sent yet when there is one, and returns what the client answered. */
export async function sendCursor(
  client: ClientBase,
  cursor: Cursor<Record<string, unknown>>,
): Promise<{ readonly answer: unknown }> {
  if (isInHeldStart(client)) await sendHeldBegin(client);
  return { answer: client.query(cursor) };
}

/** Sends a statement, in one message with a `BEGIN` that has not been sent yet when the statement allows it. */
export function sendStatement(client: ClientBase, config: QueryConfig): Promise<QueryResult> {
  if (!isInHeldStart(client)) return client.query(config);
  const unsent = unsentBegins.get(client);
  const { name, values } = config;
  // A named statement needs pg's own bookkeeping. Without parameters, the text may hold several statements, which PostgreSQL takes only as a simple query.
  if (
    unsent === undefined ||
    !takesBeginWithStatement(client) ||
    name ||
    values === undefined ||
    values.length === 0
  ) {
    return sendAlone(client, config);
  }
  return sendJoined(client, unsent, config);
}

export function isStartUnconfirmed(error: unknown): error is Error {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === 'DRIVER.TRANSACTION_START_UNCONFIRMED'
  );
}

function startUnconfirmed(beginAnswered: boolean, cause?: unknown): Error {
  const missing = beginAnswered
    ? 'pg reported the end of a BEGIN and the statement sent with it without an answer to the statement, or with one too many. The statement may have been stored.'
    : 'The server ran a statement without confirming the BEGIN that was sent with it. The statement may have been stored outside a transaction.';
  return Object.assign(
    driverError(
      'DRIVER.TRANSACTION_START_UNCONFIRMED',
      `${missing} The Postgres driver closed the connection.`,
    ),
    {
      why: 'A connection pooler that drops an answer causes this, or a version of pg that sends the two apart.',
      nextActions: [
        CHECK_WHAT_THE_STATEMENT_STORED,
        {
          kind: 'edit-file' as const,
          label:
            "Until the cause is fixed, make the driver send the BEGIN by itself: give every pg client a query() of its own, for example with pool.on('connect', (client) => { client.query = client.query.bind(client); }).",
        },
      ],
      ...ifDefined('cause', cause),
    },
  );
}

/** Closes the connection, also of a client that the application supplied. The write may be stored in part, and pg may give each answer still to come to the wrong statement. */
function closeContradicted(client: ClientBase, unsent: UnsentBegin, error: Error): Error {
  markFailed(client, unsent, 'unconfirmed');
  destroySocket(client);
  return error;
}

async function sendJoined(
  client: ClientBase,
  unsent: UnsentBegin,
  config: QueryConfig,
): Promise<QueryResult> {
  const query = createQueryAfterBegin(unsent.sql, config);
  let result: QueryResult;
  markSent(client, unsent);
  try {
    result = await query.runOn(client);
  } catch (error) {
    if (query.contradicted) {
      throw closeContradicted(
        client,
        unsent,
        isPostgresError(error) ? error : startUnconfirmed(query.beginAnswered, error),
      );
    }
    if (query.answerPending && leftUnanswered(client, error)) {
      unansweredStarts.set(client, { unsent, query });
    } else if (!query.beginAnswered) {
      markFailed(client, unsent, 'not-started');
    }
    throw error;
  }
  if (query.contradicted) {
    throw closeContradicted(client, unsent, startUnconfirmed(query.beginAnswered));
  }
  return result;
}

/** Ends whatever transaction the server may still open, behind a statement that nobody waits for anymore. Without a time limit, because pg drops a statement that times out before it is sent. */
export function rollBackWithoutWaiting(client: ClientBase): void {
  const rollBack = async () => {
    await client.query(timedStatement({ text: 'ROLLBACK' }, LONGEST_TIMER_MILLIS));
  };
  void rollBack().catch(() => undefined);
}
