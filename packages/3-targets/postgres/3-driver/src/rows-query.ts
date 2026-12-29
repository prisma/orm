import type { SqlQueryResult } from '@internal/sql-relational-core/ast';
import { blindCast } from '@internal/utils/casts';
import { type ClientBase, Query, type QueryConfig, type QueryResult } from 'pg';
import { driverError } from './driver-error';
import { takeRows } from './pg-result-rows';
import { hasMethods } from './query-after-begin';

/** The methods of pg's `Query` that its client calls with what the server sends. `@types/pg` leaves them out. */
interface RowReceiver {
  handleRowDescription(message: { readonly fields: readonly { readonly name: string }[] }): void;
  handleDataRow(message: { readonly fields: readonly (string | null)[] }): void;
}

export interface RowsAnswer extends SqlQueryResult {
  readonly rows: readonly (readonly (string | null)[])[];
  readonly command: string | null;
}

type DoneCallback = (error: Error | null | undefined, answer: unknown) => void;

type Texts = readonly (string | null)[];

interface RowsQuery extends Query {
  readonly columns: readonly string[];
  /** Gives the rows and keeps none. */
  takeRows(): readonly Texts[];
}

interface Answered {
  readonly query: RowsQuery;
  readonly result: QueryResult;
}

type RowsQueryClass = new (config: QueryConfig, done: DoneCallback) => RowsQuery;

/**
 * A query of pg that keeps each row as the list of texts in which pg's parser read it from the server. pg's own `Query` runs a type parser over each value, builds a row of the results, announces it to listeners and adds it to a result, of which the driver needs nothing, because the runtime decodes the texts itself.
 */
function createRowsQueryClass(): RowsQueryClass {
  return class extends Query implements RowsQuery, RowReceiver {
    columns: readonly string[] = [];
    // pg's `Query` has a member `rows`, the number of rows to fetch at a time.
    #rowsRead: Texts[] = [];

    constructor(config: QueryConfig, done: DoneCallback) {
      super(config, undefined, done);
    }

    handleRowDescription({ fields }: Parameters<RowReceiver['handleRowDescription']>[0]): void {
      this.columns = fields.map(({ name }) => name);
    }

    handleDataRow({ fields }: Parameters<RowReceiver['handleDataRow']>[0]): void {
      this.#rowsRead.push(fields);
    }

    takeRows(): readonly Texts[] {
      const rows = this.#rowsRead;
      this.#rowsRead = [];
      return rows;
    }
  };
}

let rowsQueryClass: RowsQueryClass | undefined;

/** Whether pg's `Query` still has the methods that ours replaces. An application chooses its version of pg, and a later one may name them otherwise. A stand-in for pg in a test may have no `Query`. */
export function readsRowsByKnownMethods(): boolean {
  return hasMethods(Query?.prototype, ['handleRowDescription', 'handleDataRow']);
}

function rowsNotReceived(received: number, reported: number | undefined): Error {
  const fix =
    'Install the version of pg that you used before, and report the newer one to Prisma. Check whether a statement that writes was stored before you run it again.';
  return Object.assign(
    driverError(
      'DRIVER.ROWS_NOT_RECEIVED',
      `The installed version of pg passed another number of rows to Prisma than the server reported. Reported: ${reported ?? 'not passed on by pg'}. Passed: ${received}. The statement has run.`,
    ),
    { fix, nextActions: [{ kind: 'edit-file' as const, label: fix }] },
  );
}

/**
 * The answer to `query`. An application chooses its version of pg. One that hands rows over in another way than ours expects has collected in its own result what did not reach ours, so that is used, and a number of rows that differs from the server's is an error.
 *
 * PostgreSQL counts the rows of every statement that returns some, also behind rules and triggers, except `EXPLAIN`, `SHOW` and `CALL`. Without a count nothing is compared, because other servers with its protocol may give none.
 */
function answerOf(client: ClientBase, { query, result }: Answered): RowsAnswer {
  const { command, rowCount, fields } = result;
  const read = query.takeRows();
  const rows: RowsAnswer['rows'] = read.length > 0 ? read : takeRows(client, result);
  const columns = fields.length > 0 ? fields.map(({ name }) => name) : query.columns;
  if (columns.length > 0 && rowCount !== null && rows.length !== rowCount) {
    throw rowsNotReceived(rows.length, rowCount);
  }
  return { columns, rows, command };
}

/**
 * Runs a statement on pg's own client as a {@link createRowsQueryClass} query. For a statement with parameters or a name, which can't hold several statements. Only pg's own code may get the query: a tool that patches `query()` may copy it, and the copy would have no methods.
 */
export async function runForRows(client: ClientBase, config: QueryConfig): Promise<RowsAnswer> {
  // Made on the first use, because a test may load this package with a stand-in for pg that has no `Query`.
  rowsQueryClass ??= createRowsQueryClass();
  const RowsQuery = rowsQueryClass;
  try {
    // The promise gives the query and not its rows, because pg keeps the query and its callback in memory until a full garbage collection when a `query_timeout` is set. See docs/reference/freeing-query-memory.md.
    const answered = await new Promise<Answered>((resolve, reject) => {
      const query: RowsQuery = new RowsQuery(config, (error, result) => {
        if (error) {
          query.takeRows();
          return reject(error);
        }
        resolve({
          query,
          result: blindCast<QueryResult, 'pg gives its result when it gives no error'>(result),
        });
      });
      client.query(query);
    });
    return answerOf(client, answered);
  } catch (error) {
    // As pg does for a query that it makes a promise for: the stack leads to the caller and not to the socket.
    if (error instanceof Error) Error.captureStackTrace(error);
    throw error;
  }
}
