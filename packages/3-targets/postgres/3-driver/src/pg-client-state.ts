import type { ClientBase } from 'pg';

export interface ClientEventSource {
  on(event: 'error' | 'end', listener: () => void): unknown;
}

const watchedClients = new WeakSet<ClientEventSource>();
const lostClients = new WeakSet<ClientEventSource>();

/**
 * Records when a pg client emits `error` or `end`. pg emits both before the failed query's
 * promise rejects, so a caller handling that rejection already sees the loss.
 */
export function watchClientLoss<T extends ClientEventSource>(client: T): T {
  if (!watchedClients.has(client)) {
    watchedClients.add(client);
    const markLost = () => lostClients.add(client);
    client.on('error', markLost);
    client.on('end', markLost);
  }
  return client;
}

/**
 * Whether a client can no longer run queries: it emitted `error` or `end` while watched, a driver
 * gave up on it, or pg's own state says it was ended or broke before the driver saw it.
 */
export function hasLostConnection(client: ClientEventSource): boolean {
  return lostClients.has(client) || hasEndedOrBroken(client);
}

/**
 * Calls `listener` once when the connection of a client is lost, and returns a function that stops
 * the watch. pg-cursor needs it: it waits for the server's last message without regard to the
 * connection, and drops the error of a connection that is lost after the last row.
 */
export function onConnectionLoss(client: ClientBase, listener: (error: Error) => void): () => void {
  const stop = () => {
    client.removeListener?.('error', lost);
    client.removeListener?.('end', lost);
  };
  const lost = (error: Error = new Error('Connection terminated')) => {
    stop();
    listener(error);
  };
  client.on('error', lost);
  client.on('end', lost);
  return stop;
}

/** Records that a driver gave up on a client it does not own, so no driver uses it again. */
export function markClientAbandoned(client: ClientEventSource): void {
  lostClients.add(client);
}

// pg exposes no public flags for a client's connection state, so the functions below read
// pg's own `_connected`, `_connecting`, `_ending`, `_queryable` and `connection.stream` fields.

/**
 * Destroys a pg client's socket, as pg-pool does when a connect times out. Ending a client with no
 * statement in flight otherwise sends Terminate and waits for a peer that may never answer. A client
 * of another shape, such as pg-native's, is left as it is.
 */
export function destroySocket(client: object): void {
  const connection = 'connection' in client ? client.connection : undefined;
  if (typeof connection !== 'object' || connection === null || !('stream' in connection)) return;
  const stream = connection.stream;
  if (typeof stream !== 'object' || stream === null || !('destroy' in stream)) return;
  if (typeof stream.destroy === 'function') stream.destroy();
}

/** Whether a pg `Client` has connected or begun connecting. */
export function hasStartedConnecting(client: object): boolean {
  return hasConnected(client) || ('_connecting' in client && client._connecting === true);
}

export function hasConnected(client: object): boolean {
  return '_connected' in client && client._connected === true;
}

/** Whether a pg `Client` was created with `pipeline: true`, which pg has since 8.23. It then refuses every query object but its own. */
export function pipelinesStatements(client: object): boolean {
  return 'pipeline' in client && client.pipeline === true;
}

const functionToString = Function.prototype.toString;

/** Whether functions show their own source. Sentry, for one, replaces `Function.prototype.toString`, so that a wrapper shows the source of the function it wraps. */
const functionsShowTheirSource = /^function toString\(\)\s*\{\s*\[native code\]\s*\}$/.test(
  functionToString.call(functionToString),
);

/** How pg's `query()` begins, also when a bundler has minified it: it refuses a missing query before it does or calls anything else. */
const PG_QUERY_SOURCE_START =
  /^query\([^()]*\)\s*\{[^()]*\bif\s*\([^()]*\)\s*\{?\s*throw (?:new )?TypeError\(\s*["'`]Client was passed a null or undefined query/;

/** Methods that were found to be pg's own. A patch is another function, so it is never among them. */
const knownQueriesOfPg = new WeakSet<object>();

/** Whether `query()` may be something else than the method of pg's own class, such as the patch of a tracing library, a function set on this client, a subclass or a `Proxy`. Compares the source text of the method, because pg offers no other way to tell. Returns true when it isn't sure, as for a build for ES5. Unlike `hasQueryOfPg`, this also reports a `query()` that was patched on pg's own class. */
export function mayHavePatchedQuery(client: ClientBase): boolean {
  const { query } = client;
  if (typeof query !== 'function') return true;
  if (knownQueriesOfPg.has(query)) return false;
  if (!functionsShowTheirSource || !PG_QUERY_SOURCE_START.test(functionToString.call(query))) {
    return true;
  }
  knownQueriesOfPg.add(query);
  return false;
}

/** Whether a pg `Client` was created with `binary: true`, for which the server sends values in another form than text. */
export function readsBinary(client: object): boolean {
  return 'binary' in client && client.binary === true;
}

/** Whether a pg client was ended (`end()` was called) or broke (`error` made it unqueryable). */
export function hasEndedOrBroken(client: object): boolean {
  return (
    ('_ending' in client && client._ending === true) ||
    ('_queryable' in client && client._queryable === false)
  );
}

/** Whether `client.query` is the method of pg's own class, and not a function that somebody put on this client, on a subclass or in a Proxy. The client can come from another copy of pg, so `instanceof` would not tell. */
export function hasQueryOfPg(client: ClientBase): boolean {
  let pgPrototype: object | undefined;
  for (
    let prototype: object | null = Object.getPrototypeOf(client);
    prototype !== null;
    prototype = Object.getPrototypeOf(prototype)
  ) {
    if (Object.hasOwn(prototype, 'query')) pgPrototype = prototype;
  }
  return (
    pgPrototype !== undefined &&
    Object.hasOwn(pgPrototype, 'getTypeParser') &&
    Reflect.get(pgPrototype, 'query') === client.query
  );
}
