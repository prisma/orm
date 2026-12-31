import type { QueryResult } from 'pg';
import { type DriverRuntimeError, driverError } from './driver-error';

function rowsTakenError(): DriverRuntimeError {
  const fix =
    'Find the code that changes how pg works, in your application or in a package such as a tracing tool. Before it passes a result on to Prisma, it has to read the rows, keep a reference to the `rows` array, or copy the result.';
  return Object.assign(
    driverError(
      'DRIVER.RESULT_ROWS_TAKEN',
      'Prisma has read this result of pg and taken its rows out, so that they do not stay in memory.',
    ),
    {
      why: "Code in your application or in a package read the rows after Prisma had taken them out. That code changed something inside pg, such as a method of its `Query` class, and Prisma can't detect such a change. Prisma detects only a replaced `query` method, on the client or on its class, and then leaves the rows in the result.",
      fix,
      nextActions: [
        { kind: 'edit-file' as const, label: fix },
        {
          kind: 'edit-file' as const,
          label:
            'Or have that code wrap the `query` method, on `Client.prototype` or on each client, instead of changing another part of pg. Prisma detects a wrapped `query` and leaves the rows in the results.',
        },
      ],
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
