import type { QueryResult } from 'pg';
import { type DriverRuntimeError, driverError } from './driver-error';

function rowsTakenError(): DriverRuntimeError {
  const fix =
    'If you can change the code that read the rows, have it wrap the `query` method of pg, on `Client.prototype` or on each client, and read them there. Prisma detects that and leaves the rows in the results. The stack trace shows this code.';
  return Object.assign(
    driverError(
      'DRIVER.RESULT_ROWS_TAKEN',
      'Prisma has read this result of pg and taken its rows out, so that they do not stay in memory.',
    ),
    {
      why: 'Code in your application or in a package read the rows after Prisma had taken them out. Prisma takes them out only if it finds no wrapper around the `query` method of pg and no change to the code of pg. So this code got the result in a way that Prisma does not detect, such as a listener on `client.connection`.',
      fix,
      nextActions: [{ kind: 'edit-file' as const, label: fix }],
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

/**
 * Removes the rows from a result that only this driver sees. A client of pg that is asked for a promise can keep the result of a finished statement alive until a full garbage collection: see docs/reference/freeing-query-memory.md. This file can go once the lowest supported pg no longer assigns a function straight to `query.callback` in `Client.query()`.
 *
 * A result without `addRow` keeps its rows, because pg's `Result` class didn't make it: it may come from a mock that returns the same object for every statement.
 */
export function removeRowsFromResult(result: QueryResult): void {
  if (result.rows?.length > 0 && 'addRow' in result) Reflect.set(result, 'rows', takenRows);
}
