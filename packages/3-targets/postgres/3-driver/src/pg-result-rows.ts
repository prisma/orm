import type { ClientBase, QueryResult } from 'pg';
import { type DriverRuntimeError, driverError } from './driver-error';
import { hasQueryOfPg } from './pg-client-state';

function rowsTakenError(): DriverRuntimeError {
  const fix =
    'Code that replaces `Client.prototype.query` of pg has to read the rows, keep the `rows` array or copy the result before it returns the result.';
  return Object.assign(
    driverError(
      'DRIVER.RESULT_ROWS_TAKEN',
      'Prisma has read this result of pg and taken its rows out, so that they do not stay in memory.',
    ),
    {
      why: 'Code that replaces `Client.prototype.query` of pg read the rows after it had returned the result, or returned the same result twice.',
      fix,
      nextActions: [
        { kind: 'edit-file' as const, label: fix },
        {
          kind: 'edit-file' as const,
          label:
            'If the code is in a package that you installed, let it replace `query` on each client instead, for example in the `connect` event of your pool. Prisma then leaves the rows in the results.',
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
 * The rows stay where somebody may still want them: in the result of a client whose own `query` was replaced, and in one that is not of pg's `Result` class, which `addRow` tells, such as the object that a mocked `Client.prototype.query` gives for every statement.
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
