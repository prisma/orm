import { setImmediate as nextTurn } from 'node:timers/promises';
import { blindCast } from '@internal/utils/casts';
import { Client, type ClientBase, type QueryConfig, type QueryResult } from 'pg';
import type Cursor from 'pg-cursor';
import { driverError } from './driver-error';
import { isPostgresError } from './normalize-error';
import {
  hasConnected,
  hasLostConnection,
  hasQueryOfPg,
  pipelinesStatements,
} from './pg-client-state';
import { QueryAfterBegin } from './query-after-begin';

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

interface OwedBegin {
  readonly sql: string;
  /** Called before the `BEGIN` goes to pg, so that whoever gives up the client meanwhile knows that it needs a `ROLLBACK`. */
  readonly onSent: () => void;
  state: HeldBeginState;
}

/** The `BEGIN` a client owes the server. Read and changed only under the client's query lock. No byte goes to such a client unless the `BEGIN` goes first, so every statement of the driver is sent by a function of this file. */
const owedBegins = new WeakMap<ClientBase, OwedBegin>();

/** Clients on which the server may hold a transaction open that nobody will end, because the wait for a `BEGIN`, `COMMIT`, `ROLLBACK` or `ROLLBACK TO SAVEPOINT` ended without an answer, as when `query_timeout` passes. pg may not even have sent it: it drops a statement that times out while an earlier one still runs. Also clients on which a transaction that a caller holds did not start, because its held `BEGIN` failed. A write on such a client would be reported as done and never be stored, or be stored outside its transaction, so the client takes no more statements and is closed instead of released. The caller of a function here holds the client's query lock, so a statement that waits for the lock already finds the client marked. */
const unsafeClients = new WeakSet<ClientBase>();

/** Clients on which the wait for a `BEGIN` that went with a statement ended without an answer. The server may still refuse it, and a further statement would then run outside the transaction, so only a `ROLLBACK` can follow. */
const unansweredStarts = new WeakSet<ClientBase>();

/** The `query` method of each client that put a query object of ours on the wire. Found out with the first `BEGIN` of the client, which goes separately, and again when somebody patches pg's class meanwhile. */
const passesQueryObjects = new WeakMap<ClientBase, ClientBase['query']>();

/** Patched `query` methods that did not put a query object of ours on the wire, or did not take it as an ordinary query: some tracing libraries make a copy, which loses our `submit`. Kept for all clients, so that only one of them tries. */
const refusingQueryMethods = new WeakSet<ClientBase['query']>();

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

/** Whether a query object of ours goes to pg's own code. pg's native client, one of another copy of pg, a stand-in, a client in pipeline mode and one whose `query` somebody replaced get only what pg documents, so they never see such an object. A tool that patches `query` on pg's class does see it, which is why each client is tried first. */
function takesQueryObjects(client: ClientBase): boolean {
  return (
    client instanceof Client &&
    hasConnected(client) &&
    !pipelinesStatements(client) &&
    hasQueryOfPg(client)
  );
}

/** Whether the client can take a `BEGIN` together with a statement. */
export function canHoldBegin(client: ClientBase): boolean {
  return (
    passesQueryObjects.get(client) === client.query &&
    !refusingQueryMethods.has(client.query) &&
    !unansweredStarts.has(client) &&
    takesQueryObjects(client)
  );
}

/** Holds `sql`, a `BEGIN`, back until the client's next statement. */
export function holdBegin(client: ClientBase, sql: string, onSent: () => void): HeldBegin {
  const owed: OwedBegin = { sql, onSent, state: 'held' };
  owedBegins.set(client, owed);
  return owed;
}

export function forgetHeldBegin(client: ClientBase): void {
  owedBegins.delete(client);
}

function settle(client: ClientBase, owed: OwedBegin, state: 'sent' | 'failed'): void {
  owedBegins.delete(client);
  owed.state = state;
  if (state === 'failed') unsafeClients.add(client);
}

/** Sends a `BEGIN` as a query object of ours, to find out whether the client passes such objects on. Nothing goes wrong when it does not: a copy is an ordinary `BEGIN`, and when the object was refused, an ordinary one follows. Should the first be on its way after all, the server answers the second with a warning. */
async function sendTrialBegin(client: ClientBase, sql: string): Promise<void> {
  const { query: method } = client;
  const query = new QueryAfterBegin(sql);
  try {
    await query.runOn(client);
  } catch (error) {
    if (!query.refused || isPostgresError(error) || hasLostConnection(client)) throw error;
    refusingQueryMethods.add(method);
    await client.query(sql);
    return;
  }
  // What wraps query() may fail only once it has the answer.
  await nextTurn();
  if (query.submitted && !query.refused) passesQueryObjects.set(client, method);
  else refusingQueryMethods.add(method);
}

/** Sends a `BEGIN` by itself. With `learns`, it also finds out whether the next one can go with a statement. */
export async function sendBegin(client: ClientBase, sql: string, learns = false): Promise<void> {
  if (unansweredStarts.has(client)) throw noLongerUsable();
  try {
    if (
      learns &&
      passesQueryObjects.get(client) !== client.query &&
      !refusingQueryMethods.has(client.query) &&
      takesQueryObjects(client)
    ) {
      await sendTrialBegin(client, sql);
    } else {
      await client.query(sql);
    }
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
    if (leftUnanswered(client, error)) unsafeClients.add(client);
    throw error;
  }
}

/** Whether something has to happen before a statement can go to the client. */
function isInHeldStart(client: ClientBase): boolean {
  return owedBegins.has(client) || unansweredStarts.has(client);
}

async function payOwedBegin(client: ClientBase): Promise<void> {
  if (unansweredStarts.has(client)) throw noLongerUsable();
  const owed = owedBegins.get(client);
  if (owed === undefined) return;
  owed.onSent();
  try {
    await client.query(owed.sql);
  } catch (error) {
    settle(client, owed, 'failed');
    throw error;
  }
  settle(client, owed, 'sent');
  // Whoever gave the client up meanwhile has sent a ROLLBACK, behind which the statement would run outside the transaction.
  assertClientUsable(client);
}

/** Sends a statement, after an owed `BEGIN` when there is one. */
export async function sendAlone(
  client: ClientBase,
  statement: string | QueryConfig,
): Promise<QueryResult> {
  if (isInHeldStart(client)) await payOwedBegin(client);
  return client.query(statement);
}

/** Gives the client a cursor to open, after an owed `BEGIN` when there is one, and returns what the client answered. */
export async function sendCursor(
  client: ClientBase,
  cursor: Cursor<Record<string, unknown>>,
): Promise<{ readonly answer: unknown }> {
  if (isInHeldStart(client)) await payOwedBegin(client);
  return { answer: client.query(cursor) };
}

/** Sends a statement, in one message with an owed `BEGIN` when the statement allows it. */
export function sendStatement(client: ClientBase, config: QueryConfig): Promise<QueryResult> {
  if (!isInHeldStart(client)) return client.query(config);
  const owed = owedBegins.get(client);
  const { name, values } = config;
  // A named statement needs pg's own bookkeeping. A copy of a statement without values would run outside the transaction instead of being refused.
  if (
    owed === undefined ||
    !canHoldBegin(client) ||
    name ||
    values === undefined ||
    values.length === 0
  ) {
    return sendAlone(client, config);
  }
  return sendJoined(client, owed, config);
}

async function sendJoined(
  client: ClientBase,
  owed: OwedBegin,
  config: QueryConfig,
): Promise<QueryResult> {
  const { query: method } = client;
  const query = new QueryAfterBegin(owed.sql, config);
  let result: QueryResult;
  owed.onSent();
  try {
    result = await query.runOn(client);
  } catch (error) {
    if (!query.submitted && !hasLostConnection(client) && (query.refused || isPostgresError(error)))
      refusingQueryMethods.add(method);
    if (query.beginAnswered) settle(client, owed, 'sent');
    else if (query.submitted && !query.answeredOtherwise && leftUnanswered(client, error)) {
      settle(client, owed, 'sent');
      unansweredStarts.add(client);
    } else if (!query.submitted && isPostgresError(error) && !hasLostConnection(client)) {
      throw queryCopiedError(error);
    } else settle(client, owed, 'failed');
    throw error;
  }
  if (!query.beginAnswered) {
    if (!query.submitted) refusingQueryMethods.add(method);
    settle(client, owed, 'failed');
    throw driverError(
      'DRIVER.TRANSACTION_START_UNCONFIRMED',
      'The server ran a statement without confirming the BEGIN that was sent with it. The statement may have been stored outside a transaction. The Postgres driver closed the connection.',
    );
  }
  settle(client, owed, 'sent');
  return result;
}

function queryCopiedError(cause: unknown): Error {
  const error = driverError(
    'DRIVER.QUERY_COPIED',
    'Something that wraps the query() method of the pg client, such as a tracing library, sent a copy of the query object the Postgres driver gave it, without the BEGIN that starts the transaction.',
  );
  return Object.assign(error, { cause });
}

/** Ends whatever transaction the server may still open, behind a statement that nobody waits for anymore. Without a time limit, because pg drops a statement that times out before it is sent. */
export function rollBackWithoutWaiting(client: ClientBase): void {
  const rollback = { text: 'ROLLBACK', query_timeout: 2 ** 31 - 1 };
  void blindCast<Promise<unknown>, 'pg answers a query config without a callback with a promise'>(
    client.query(rollback),
  ).catch(() => undefined);
}
