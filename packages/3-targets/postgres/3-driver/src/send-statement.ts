import { blindCast } from '@internal/utils/casts';
import { Client, type ClientBase, type QueryConfig, type QueryResult } from 'pg';
import type Cursor from 'pg-cursor';
import { driverError } from './driver-error';
import { isPostgresError } from './normalize-error';
import { hasConnected, hasLostConnection } from './pg-client-state';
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
  readonly onSent: () => void;
  state: HeldBeginState;
}

/** The `BEGIN` a client owes the server. Read and changed only under the client's query lock. No byte goes to such a client unless the `BEGIN` goes first, so every statement of the driver is sent by a function of this file. */
const owedBegins = new WeakMap<ClientBase, OwedBegin>();

/** Clients on which the server may hold a transaction open that nobody will end, because the wait for a `BEGIN`, `COMMIT`, `ROLLBACK` or `ROLLBACK TO SAVEPOINT` ended without an answer, as when `query_timeout` passes. pg may not even have sent it: it drops a statement that times out while an earlier one still runs. Also clients on which a transaction that a caller holds did not start, because its held `BEGIN` failed. A write on such a client would be reported as done and never be stored, or be stored outside its transaction, so the client takes no more statements and is closed instead of released. The caller of a function here holds the client's query lock, so a statement that waits for the lock already finds the client marked. */
const unsafeClients = new WeakSet<ClientBase>();

/** Whether a client puts a query object of ours on the wire, or a copy that lost our `submit`, as some tracing libraries make. Found out with the first `BEGIN` of the client, which goes separately. */
const passesQueryObjects = new WeakMap<ClientBase, boolean>();

export function isUnsafe(client: ClientBase): boolean {
  return unsafeClients.has(client);
}

/** Whether `error` ended the wait for a statement that the server may still run. */
function leftUnanswered(client: ClientBase, error: unknown): boolean {
  return !isPostgresError(error) && !hasLostConnection(client);
}

/** Whether the client can take a `BEGIN` together with a statement. Only pg's own client is known to do so: pg's native client, one of another copy of pg and a stand-in all get the `BEGIN` separately. */
export function canHoldBegin(client: ClientBase): boolean {
  return client instanceof Client && passesQueryObjects.get(client) === true;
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
  if (state === 'sent') owed.onSent();
  else unsafeClients.add(client);
}

/** Sends a `BEGIN` by itself. With `learns`, it also finds out whether the client passes our query objects on: a copy of this one is an ordinary `BEGIN`, so nothing goes wrong when it does not. */
export async function sendBegin(client: ClientBase, sql: string, learns = false): Promise<void> {
  try {
    if (
      learns &&
      client instanceof Client &&
      hasConnected(client) &&
      !passesQueryObjects.has(client)
    ) {
      const query = new QueryAfterBegin(sql);
      await query.runOn(client);
      passesQueryObjects.set(client, query.submitted);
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
  try {
    return await sendAlone(client, sql);
  } catch (error) {
    if (leftUnanswered(client, error)) unsafeClients.add(client);
    throw error;
  }
}

async function payOwedBegin(client: ClientBase): Promise<void> {
  const owed = owedBegins.get(client);
  if (owed === undefined) return;
  try {
    await client.query(owed.sql);
  } catch (error) {
    settle(client, owed, 'failed');
    throw error;
  }
  settle(client, owed, 'sent');
}

/** Sends a statement, after an owed `BEGIN` when there is one. */
export async function sendAlone(
  client: ClientBase,
  statement: string | QueryConfig,
): Promise<QueryResult> {
  await payOwedBegin(client);
  return client.query(statement);
}

/** Gives the client a cursor to open, after an owed `BEGIN` when there is one, and returns what the client answered. */
export async function sendCursor(
  client: ClientBase,
  cursor: Cursor<Record<string, unknown>>,
): Promise<{ readonly answer: unknown }> {
  await payOwedBegin(client);
  return { answer: client.query(cursor) };
}

/** Sends a statement, in one message with an owed `BEGIN` when the statement allows it. */
export async function sendStatement(client: ClientBase, config: QueryConfig): Promise<QueryResult> {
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
  const query = new QueryAfterBegin(owed.sql, config);
  let result: QueryResult;
  try {
    result = await query.runOn(client);
  } catch (error) {
    if (query.beginAnswered) settle(client, owed, 'sent');
    else if (query.submitted && !query.answeredOtherwise && leftUnanswered(client, error)) {
      settle(client, owed, 'sent');
    } else if (!query.submitted && isPostgresError(error)) {
      passesQueryObjects.set(client, false);
      throw queryCopiedError(error);
    } else settle(client, owed, 'failed');
    throw error;
  }
  if (!query.beginAnswered) {
    settle(client, owed, 'failed');
    throw queryCopiedError(undefined);
  }
  settle(client, owed, 'sent');
  return result;
}

function queryCopiedError(cause: unknown): Error {
  const error = driverError(
    'DRIVER.QUERY_COPIED',
    'Something that wraps the query() method of the pg client, such as a tracing library, sent a copy of the query object the Postgres driver gave it, without the BEGIN that starts the transaction.',
  );
  return cause === undefined ? error : Object.assign(error, { cause });
}

/** Ends whatever transaction the server may still open, behind a statement that nobody waits for anymore. Without a time limit, because pg drops a statement that times out before it is sent. */
export function rollBackWithoutWaiting(client: ClientBase): void {
  const rollback = { text: 'ROLLBACK', query_timeout: 2 ** 31 - 1 };
  void blindCast<Promise<unknown>, 'pg answers a query config without a callback with a promise'>(
    client.query(rollback),
  ).catch(() => undefined);
}
