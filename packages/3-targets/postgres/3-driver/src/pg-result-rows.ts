import type { QueryResult } from 'pg';
import { type DriverRuntimeError, driverError } from './driver-error';

function rowsTakenError(): DriverRuntimeError {
  const fix =
    'Read the rows, keep the `rows` array or copy the result before Prisma gets the result.';
  return Object.assign(
    driverError(
      'DRIVER.RESULT_ROWS_TAKEN',
      'Prisma has read this result of pg and taken its rows out, so that they do not stay in memory.',
    ),
    {
      why: 'Prisma takes the rows out only when nobody has replaced `query` of the client or of its class. So something inside pg was changed, such as a method of its `Query` class, and that code read the rows later.',
      fix,
      nextActions: [
        { kind: 'edit-file' as const, label: fix },
        {
          kind: 'edit-file' as const,
          label:
            'Or replace `Client.prototype.query` instead, or `query` on each client. Prisma then leaves the rows in the results.',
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
 * Takes the rows out of a result that pg made. A client of pg that is asked for a promise can keep the result of a finished statement alive until a full garbage collection: see docs/reference/freeing-query-memory.md. This file can go once the lowest supported pg no longer assigns a function straight to `query.callback` in `Client.query()`.
 *
 * The rows stay where somebody may still want them. `sentByPg` says that nobody could see the result, because `hasQueryOfPg` held for the client when the statement was sent. And a result that is not of pg's `Result` class, which `addRow` tells, may be the object that a stand-in for pg gives for every statement.
 */
export function takeRows(result: QueryResult, sentByPg: boolean): QueryResult['rows'] {
  const { rows } = result;
  if (sentByPg && rows?.length > 0 && 'addRow' in result) {
    Reflect.set(result, 'rows', takenRows);
  }
  return rows;
}
