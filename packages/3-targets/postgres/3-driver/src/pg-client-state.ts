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
  return (
    ('_connected' in client && client._connected === true) ||
    ('_connecting' in client && client._connecting === true)
  );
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

const functionToString = Function.prototype.toString;
/** Whether `Function.prototype.toString` is still the JavaScript engine's own function, whose source reads `[native code]`. A tool can replace it before this module loads. Sentry does, and then a wrapper shows the source of the function that it wraps. */
const isFunctionToStringNative = functionToString.call(functionToString).includes('[native code]');

/** The source of a function or class, or an empty text when it can't be known. */
function sourceOf(value: unknown): string {
  return isFunctionToStringNative && typeof value === 'function'
    ? functionToString.call(value)
    : '';
}

const inClassSourceByQueryMethod = new WeakMap<object, boolean>();

/** Whether the source of the class with this prototype contains the source of `query`, as its method `query`. If somebody replaced the method, the class doesn't contain the source of the replacement. This also works in bundled code, because a bundler changes the method together with its class. */
function isQueryMethodInClassSource(query: object, prototype: object): boolean {
  let found = inClassSourceByQueryMethod.get(query);
  if (found === undefined) {
    const source = sourceOf(query);
    found = source.startsWith('query(') && sourceOf(prototype.constructor).includes(source);
    inClassSourceByQueryMethod.set(query, found);
  }
  return found;
}

/** Whether this is the prototype of pg's own client class. `_handleDataRow` receives the rows from the server, so a class that only passes calls on to a client of pg doesn't have it, even if it has `getTypeParser`. */
function isPgClientPrototype(prototype: object): boolean {
  return ['getTypeParser', '_handleDataRow'].every((name) => Object.hasOwn(prototype, name));
}

/**
 * Whether `client.query` is still the method that pg wrote, so that only this driver sees the results. If it is, the driver may ask for each row as an array of values, and removes the rows from the result after it has read them. If somebody replaced it, that code may read or change rows by column name, keep the result, or return the same result for a later query, as a cache does. The driver then asks for rows as objects and leaves them in the result.
 *
 * It can be replaced on one client, on a subclass, by a Proxy or, for all clients, on `Client.prototype`, as tracing tools do. When in doubt the answer is no, which only costs time. A wrong yes would make a wrapper that masks a value miss it, without an error. Ask at the moment the statement is sent, because the method can be replaced at any time.
 *
 * The client can come from another copy of pg, so `instanceof` would not tell.
 */
export function hasOriginalQueryMethod(client: ClientBase): boolean {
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
    isPgClientPrototype(pgPrototype) &&
    isQueryMethodInClassSource(client.query, pgPrototype)
  );
}
