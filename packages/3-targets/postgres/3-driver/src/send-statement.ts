import { blindCast } from '@internal/utils/casts';
import { Client, type ClientBase, type QueryConfig, type QueryResult } from 'pg';
import type Cursor from 'pg-cursor';
import { driverError } from './driver-error';
import { isPostgresError } from './normalize-error';
import {
  destroySocket,
  hasConnected,
  hasLostConnection,
  hasPatchedQuery,
  pipelinesStatements,
  readsBinary,
} from './pg-client-state';
import { createQueryAfterBegin, takesQueryAfterBegin } from './query-after-begin';
import { type RowsAnswer, readsRowsByKnownMethods, runForRows } from './rows-query';

/**
 * What became of a `BEGIN` the driver held back.
 *
 * - `held`: nothing was sent.
 * - `sent`: the server has it, or will get to it, and the connection can still send a `ROLLBACK`.
 * - `failed`: the transaction did not start, or nobody can say whether it did, so the connection must be closed.
 */
export type HeldBeginState = 'held' | 'sent' | 'failed';

export interface HeldBegin {
  readonly state: HeldBeginState;
}

interface UnsentBegin {
  readonly sql: string;
  /** Called before the `BEGIN` goes to pg, so that whoever gives up the client meanwhile knows that it needs a `ROLLBACK`. */
  readonly onSent: () => void;
  state: HeldBeginState;
}

/** The `BEGIN` of each client that has not been sent yet. Read and changed only under the client's query lock. No byte goes to such a client unless the `BEGIN` goes first, so every statement of the driver is sent by a function of this file. */
const unsentBegins = new WeakMap<ClientBase, UnsentBegin>();

/** Clients on which the server may hold a transaction open that nobody will end, because the wait for a `BEGIN`, `COMMIT`, `ROLLBACK` or `ROLLBACK TO SAVEPOINT` ended without an answer, as when `query_timeout` passes, or because the server refused the `ROLLBACK`, as when a late cancel hits it. pg may not even have sent it: it drops a statement that times out while an earlier one still runs. Also clients on which a transaction that a caller holds did not start, because its held `BEGIN` failed. A write on such a client would be reported as done and never be stored, or be stored outside its transaction, so the client takes no more statements and is closed instead of released. The caller of a function here holds the client's query lock, so a statement that waits for the lock already finds the client marked. */
const unsafeClients = new WeakSet<ClientBase>();

/** Clients on which the wait for a `BEGIN` that went with a statement ended without an answer. The server may still refuse it, and a further statement would then run outside the transaction, so only a `ROLLBACK` can follow. Once the server has answered that, no transaction is open and the client can be used again. A lone `BEGIN` without an answer closes the client instead; here that would close it whenever a first statement is slow. */
const unansweredStarts = new WeakSet<ClientBase>();

export function isUnsafe(client: ClientBase): boolean {
  return unsafeClients.has(client);
}

/** Whether the client can't go to another caller. */
export function mustBeClosed(client: ClientBase): boolean {
  return isUnsafe(client) || unansweredStarts.has(client);
}

export function assertClientUsable(client: ClientBase): void {
  if (hasLostConnection(client) || isUnsafe(client)) throw noLongerUsable();
}

function noLongerUsable(): Error {
  return driverError('DRIVER.NOT_CONNECTED', 'Postgres connection is no longer usable.');
}

/** Whether `error` ended the wait for a statement that the server may still run. */
function leftUnanswered(client: ClientBase, error: unknown): boolean {
  return !isPostgresError(error) && !hasLostConnection(client);
}

/** Whether the client can take a `BEGIN` together with a statement. They go to it as a query object of ours, and only when no code but pg's own stands between the driver and the socket: whatever wraps `query()` could send the statement without the `BEGIN`, and a write would then be stored in part. Asked before each use and never remembered, because a patch can come later. pg's native client, one of another copy of pg, a stand-in, a client in pipeline mode and a pg without the methods it needs don't take such an object. */
export function canHoldBegin(client: ClientBase): boolean {
  return takesQueryObjects(client) && takesQueryAfterBegin(client) && !unansweredStarts.has(client);
}

function takesQueryObjects(client: ClientBase): boolean {
  return (
    client instanceof Client &&
    hasConnected(client) &&
    !pipelinesStatements(client) &&
    !hasPatchedQuery(client)
  );
}

/** Sends a statement and returns its rows as pg's parser read them. `undefined`, having sent nothing, when the statement has to go another way: one that may hold several statements, one that a `BEGIN` goes with, and one for a client that takes no query object of ours or reads results as binary, and any with a pg whose `Query` receives rows by other methods. */
export function sendForRows(
  client: ClientBase,
  config: QueryConfig,
): Promise<RowsAnswer> | undefined {
  const holdsOneStatement = config.name !== undefined || (config.values?.length ?? 0) > 0;
  if (
    !holdsOneStatement ||
    isInHeldStart(client) ||
    readsBinary(client) ||
    !takesQueryObjects(client) ||
    !readsRowsByKnownMethods()
  ) {
    return undefined;
  }
  return runForRows(client, config);
}

/** Holds `sql`, a `BEGIN`, back until the client's next statement. */
export function holdBegin(client: ClientBase, sql: string, onSent: () => void): HeldBegin {
  const unsent: UnsentBegin = { sql, onSent, state: 'held' };
  unsentBegins.set(client, unsent);
  return unsent;
}

export function forgetHeldBegin(client: ClientBase): void {
  unsentBegins.delete(client);
}

function settle(client: ClientBase, unsent: UnsentBegin, state: 'sent' | 'failed'): void {
  unsentBegins.delete(client);
  unsent.state = state;
  if (state === 'failed') unsafeClients.add(client);
}

/** Sends a `BEGIN` by itself. */
export async function sendBegin(client: ClientBase, sql: string): Promise<void> {
  if (unansweredStarts.has(client)) throw noLongerUsable();
  try {
    await client.query(sql);
  } catch (error) {
    if (leftUnanswered(client, error)) unsafeClients.add(client);
    throw error;
  }
}

/** Sends a statement that ends a transaction, or that undoes a part of one. */
export async function sendTransactionStatement(
  client: ClientBase,
  sql: string,
): Promise<QueryResult> {
  if (sql === 'ROLLBACK') unansweredStarts.delete(client);
  else if (unansweredStarts.has(client)) throw noLongerUsable();
  try {
    return await sendAlone(client, sql);
  } catch (error) {
    const refused = isPostgresError(error) && sql !== 'ROLLBACK';
    if (!refused && !hasLostConnection(client)) unsafeClients.add(client);
    throw error;
  }
}

/** Whether something has to happen before a statement can go to the client. */
function isInHeldStart(client: ClientBase): boolean {
  return unsentBegins.has(client) || unansweredStarts.has(client);
}

async function sendHeldBegin(client: ClientBase): Promise<void> {
  if (unansweredStarts.has(client)) throw noLongerUsable();
  const unsent = unsentBegins.get(client);
  if (unsent === undefined) return;
  unsent.onSent();
  try {
    await client.query(unsent.sql);
  } catch (error) {
    settle(client, unsent, 'failed');
    throw error;
  }
  settle(client, unsent, 'sent');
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
    !canHoldBegin(client) ||
    name ||
    values === undefined ||
    values.length === 0
  ) {
    return sendAlone(client, config);
  }
  return sendJoined(client, unsent, config);
}

function startUnconfirmed(beginAnswered: boolean): Error {
  const missing = beginAnswered
    ? 'pg reported the end of a BEGIN and the statement sent with it without an answer to the statement. The statement may have been stored.'
    : 'The server ran a statement without confirming the BEGIN that was sent with it. The statement may have been stored outside a transaction.';
  const fix =
    "Check whether the statement was stored before you run the work again. A connection pooler that drops an answer causes this, or a version of pg that sends the two apart. Until it is fixed, make the driver send the BEGIN by itself: give every pg client a query() of its own, for example with pool.on('connect', (client) => { client.query = client.query.bind(client); }).";
  return Object.assign(
    driverError(
      'DRIVER.TRANSACTION_START_UNCONFIRMED',
      `${missing} The Postgres driver closed the connection. ${fix}`,
    ),
    { fix },
  );
}

async function sendJoined(
  client: ClientBase,
  unsent: UnsentBegin,
  config: QueryConfig,
): Promise<QueryResult> {
  const query = createQueryAfterBegin(unsent.sql, config);
  let result: QueryResult;
  unsent.onSent();
  try {
    result = await query.runOn(client);
  } catch (error) {
    if (query.beginAnswered) settle(client, unsent, 'sent');
    else if (query.submitted && !query.answeredOtherwise && leftUnanswered(client, error)) {
      settle(client, unsent, 'sent');
      unansweredStarts.add(client);
    } else settle(client, unsent, 'failed');
    throw error;
  }
  if (!query.beginAnswered || !query.statementAnswered) {
    settle(client, unsent, 'failed');
    // Also on a client that the application supplied. The write may be stored in part, and when the statement has no answer yet, pg would take each answer still to come for the answer to the next statement.
    destroySocket(client);
    throw startUnconfirmed(query.beginAnswered);
  }
  settle(client, unsent, 'sent');
  return result;
}

/** Ends whatever transaction the server may still open, behind a statement that nobody waits for anymore. Without a time limit, because pg drops a statement that times out before it is sent. */
export function rollBackWithoutWaiting(client: ClientBase): void {
  const rollback = { text: 'ROLLBACK', query_timeout: 2 ** 31 - 1 };
  void blindCast<Promise<unknown>, 'pg answers a query config without a callback with a promise'>(
    client.query(rollback),
  ).catch(() => undefined);
}
