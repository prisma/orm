import type { SqlQueryResult } from '@internal/sql-relational-core/ast';
import { blindCast } from '@internal/utils/casts';
import { type ClientBase, Query, type QueryConfig } from 'pg';

/** What pg's `Query` hands its callback when the server has answered. `command` is `null` for an empty statement. */
interface PgAnswer {
  readonly command: string | null;
}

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

interface RowsQuery extends Query {
  readonly columns: readonly string[];
  readonly rowsRead: readonly (readonly (string | null)[])[];
}

type RowsQueryClass = new (config: QueryConfig, done: DoneCallback) => RowsQuery;

/**
 * A query of pg that keeps each row as the list of texts in which pg's parser read it from the server. pg's own `Query` runs a type parser over each value, builds a row of the results, announces it to listeners and adds it to a result, of which the driver needs nothing, because the runtime decodes the texts itself.
 */
function createRowsQueryClass(): RowsQueryClass {
  return class extends Query implements RowsQuery, RowReceiver {
    columns: readonly string[] = [];
    // pg's `Query` has a member `rows`, the number of rows to fetch at a time.
    readonly rowsRead: (readonly (string | null)[])[] = [];

    constructor(config: QueryConfig, done: DoneCallback) {
      super(config, undefined, done);
    }

    handleRowDescription({ fields }: Parameters<RowReceiver['handleRowDescription']>[0]): void {
      this.columns = fields.map(({ name }) => name);
    }

    handleDataRow({ fields }: Parameters<RowReceiver['handleDataRow']>[0]): void {
      this.rowsRead.push(fields);
    }
  };
}

let rowsQueryClass: RowsQueryClass | undefined;

/**
 * Runs a statement on pg's own client as a {@link createRowsQueryClass} query. For a statement with parameters or a name, which can't hold several statements. Only pg's own code may get the query: a tool that patches `query()` may copy it, and the copy would have no methods.
 */
export async function runForRows(client: ClientBase, config: QueryConfig): Promise<RowsAnswer> {
  // Made on the first use, because a test may load this package with a stand-in for pg that has no `Query`.
  rowsQueryClass ??= createRowsQueryClass();
  const RowsQuery = rowsQueryClass;
  try {
    return await new Promise((resolve, reject) => {
      const query: RowsQuery = new RowsQuery(config, (error, answer) => {
        if (error) return reject(error);
        const { command } = blindCast<PgAnswer, 'pg gives its result when it gives no error'>(
          answer,
        );
        resolve({ columns: query.columns, rows: query.rowsRead, command });
      });
      client.query(query);
    });
  } catch (error) {
    // As pg does for a query that it makes a promise for: the stack leads to the caller and not to the socket.
    if (error instanceof Error) Error.captureStackTrace(error);
    throw error;
  }
}
