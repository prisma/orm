import type { ClientBase, QueryResult } from 'pg';
import { type DriverRuntimeError, driverError } from './driver-error';

function rowsTakenError(): DriverRuntimeError {
  return Object.assign(
    driverError(
      'DRIVER.RESULT_ROWS_TAKEN',
      'Prisma has read this result of pg and taken its rows out, so that they do not stay in memory.',
    ),
    {
      fix: 'Code that replaces `Client.prototype.query` of pg has to read the rows, keep the `rows` array or copy the result before it returns the result.',
    },
  );
}

function refuse(): never {
  throw rowsTakenError();
}

/** Stands where the rows were. An empty array would look like a query without rows to code that keeps results. `console.log` shows the text, and everything that reads or changes the array throws. */
const takenRows: QueryResult['rows'] = new Proxy(
  ['taken by Prisma, see DRIVER.RESULT_ROWS_TAKEN'],
  {
    get: refuse,
    has: refuse,
    ownKeys: refuse,
    getOwnPropertyDescriptor: refuse,
    set: refuse,
    defineProperty: refuse,
    deleteProperty: refuse,
    preventExtensions: refuse,
    setPrototypeOf: refuse,
  },
);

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

/**
 * Takes the rows out of a result that pg made. A client of pg that is asked for a promise keeps the result of a finished statement alive until a full garbage collection: see "What a call may leave behind" in docs/architecture docs/subsystems/4. Runtime & Middleware Framework.md. This file can go once the lowest supported pg no longer assigns a function straight to `query.callback` in `Client.query()`.
 *
 * The rows stay where somebody may still want them: in the result of a client whose `query` was replaced, and in one that is not of pg's `Result` class, which `addRow` tells, such as the object that a mocked `Client.prototype.query` gives for every statement.
 */
export function takeRows(client: ClientBase, result: QueryResult): QueryResult['rows'] {
  const { rows } = result;
  if (rows?.length > 0 && 'addRow' in result && hasQueryOfPg(client)) {
    Reflect.set(result, 'rows', takenRows);
  }
  return rows;
}

/** Takes the rows out of a result that nobody reads them from, which may be one that was given before. */
export function dropRows(client: ClientBase, result: QueryResult): void {
  if (result.rows !== takenRows) takeRows(client, result);
}
