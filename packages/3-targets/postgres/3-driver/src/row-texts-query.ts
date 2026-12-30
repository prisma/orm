import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import { Client, type ClientBase, type Connection, type QueryConfig, type QueryResult } from 'pg';
import {
  CHECK_WHAT_THE_STATEMENT_STORED,
  type DriverRuntimeError,
  driverError,
} from './driver-error';
import {
  destroySocket,
  hasConnected,
  hasQueryOfPg,
  markClientAbandoned,
  mayHavePatchedQuery,
  pipelinesStatements,
  readsBinary,
} from './pg-client-state';

/** The values of one row, as the texts that the server sent. */
type RowTexts = readonly (string | null)[];

export interface RowTextsAnswer {
  readonly columns: readonly string[];
  readonly rows: readonly RowTexts[];
  /** `null` when the statement was empty. */
  readonly command: string | null;
}

type Callback = (error: Error | null | undefined, result?: QueryResult) => void;

/** The parts of pg's own query object that this file uses. `@types/pg` declares only `submit`. */
interface PgQuery {
  submit(connection: Connection): Error | null | undefined;
  handleRowDescription(message: RowDescription): void;
  handleDataRow(message: DataRow): void;
  handleEmptyQuery(connection: Connection): void;
  handleCommandComplete(message: unknown, connection: Connection): void;
  handleReadyForQuery(connection: Connection): void;
}

interface RowDescription {
  readonly fields: readonly { readonly name: string }[];
}

interface DataRow {
  readonly fields: RowTexts;
}

const QUERY_METHODS = [
  'submit',
  'handleRowDescription',
  'handleDataRow',
  'handleEmptyQuery',
  'handleCommandComplete',
  'handleReadyForQuery',
] as const satisfies readonly (keyof PgQuery)[];

type PgQueryClass = new (config: QueryConfig, values: undefined, callback: Callback) => PgQuery;

function isPgQueryClass(value: unknown): value is PgQueryClass {
  if (typeof value !== 'function') return false;
  const { prototype } = value;
  return QUERY_METHODS.every((name) => typeof prototype?.[name] === 'function');
}

/** The class of the query objects that pg's client makes. `@types/pg` doesn't declare it on `Client`. It is not taken from the exports of pg, because an application may mock `pg` in its tests with the real `Client` and without `Query`. */
function pgQueryClass(): PgQueryClass | undefined {
  const queryClass: unknown = Reflect.get(Client, 'Query');
  return isPgQueryClass(queryClass) ? queryClass : undefined;
}

interface RowTextsQuery extends PgQuery {
  /** The answer, or `undefined` when this object has not seen all of it. It can be taken once. */
  takeAnswer(result: QueryResult): RowTextsAnswer | undefined;
}

type RowTextsQueryClass = new (config: QueryConfig, callback: Callback) => RowTextsQuery;

/**
 * A query object that keeps each row as the texts that pg's protocol parser read from the server. pg's own query object would run a type parser over each value, build a row, announce it to listeners and add it to a result. The driver needs none of that, because the runtime decodes the texts itself.
 *
 * It also records which of the server's messages have reached it. An answer counts only when all of them did, and in the order in which PostgreSQL sends them: the columns, the rows, the end of the statement, and the end of the whole answer. Otherwise a copy of this object was sent, the installed pg hands messages over in another way, or something between the driver and the server dropped one.
 */
function createRowTextsQueryClass(): RowTextsQueryClass {
  const QueryOfPg = pgQueryClass();
  if (QueryOfPg === undefined) {
    throw new InvariantError('The installed pg has no query class that the driver can extend');
  }

  return class extends QueryOfPg implements RowTextsQuery {
    #columns: readonly string[] | undefined;
    #rows: RowTexts[] = [];
    #progress: 'made' | 'sent' | 'completed' | 'ended' = 'made';
    #outOfOrder = false;

    constructor(config: QueryConfig, callback: Callback) {
      super(config, undefined, callback);
    }

    override submit(connection: Connection): Error | null | undefined {
      this.#advance('made', 'sent');
      return super.submit(connection);
    }

    override handleRowDescription({ fields }: RowDescription): void {
      if (this.#progress !== 'sent' || this.#columns !== undefined) this.#outOfOrder = true;
      this.#columns = fields.map(({ name }) => name);
    }

    override handleDataRow({ fields }: DataRow): void {
      if (this.#progress !== 'sent' || fields.length !== this.#columns?.length) {
        this.#outOfOrder = true;
      }
      this.#rows.push(fields);
    }

    override handleEmptyQuery(connection: Connection): void {
      this.#advance('sent', 'completed');
      super.handleEmptyQuery(connection);
    }

    override handleCommandComplete(message: unknown, connection: Connection): void {
      this.#advance('sent', 'completed');
      super.handleCommandComplete(message, connection);
    }

    override handleReadyForQuery(connection: Connection): void {
      this.#advance('completed', 'ended');
      super.handleReadyForQuery(connection);
    }

    takeAnswer({ command, rowCount }: QueryResult): RowTextsAnswer | undefined {
      const columns = this.#columns ?? [];
      const rows = this.#rows;
      this.#rows = [];
      if (this.#progress !== 'ended' || this.#outOfOrder) return undefined;
      // PostgreSQL counts the rows of every statement that returns some, except `SHOW`, `EXPLAIN` and `CALL`.
      if (columns.length > 0 && rowCount !== null && rowCount !== rows.length) return undefined;
      return { columns, rows, command };
    }

    #advance(from: 'made' | 'sent' | 'completed', to: 'sent' | 'completed' | 'ended'): void {
      if (this.#progress !== from) this.#outOfOrder = true;
      this.#progress = to;
    }
  };
}

let rowTextsQueryClass: RowTextsQueryClass | undefined;

/**
 * Whether `config` can be sent to `client` as a {@link createRowTextsQueryClass} object. Only pg's own code may get one: a wrapper around `query()`, such as that of a tracing tool, may send a copy, and the answer would reach the copy. It is asked each time, because somebody can put a wrapper there later.
 *
 * A text without parameters and without a name may hold several statements, which this object doesn't know.
 */
export function canFetchRowTexts(client: ClientBase, config: QueryConfig): boolean {
  return (
    (config.name !== undefined || (config.values?.length ?? 0) > 0) &&
    client instanceof Client &&
    hasConnected(client) &&
    !readsBinary(client) &&
    !pipelinesStatements(client) &&
    hasQueryOfPg(client) &&
    !mayHavePatchedQuery(client) &&
    pgQueryClass() !== undefined
  );
}

function answerNotReceivedError(): DriverRuntimeError {
  return Object.assign(
    driverError(
      'DRIVER.ANSWER_NOT_RECEIVED',
      'The driver did not receive the complete answer to a statement, so it has closed the connection.',
    ),
    {
      why: 'pg reported that the statement was done, but a part of the answer did not reach the driver, or came in another order than PostgreSQL sends it. Something between the driver and the server may have dropped it, or the installed version of pg hands it over in another way.',
      nextActions: [
        CHECK_WHAT_THE_STATEMENT_STORED,
        {
          kind: 'user-choice' as const,
          label:
            'If it happens again, install the version of pg that you used before, and report it at https://github.com/prisma/orm/issues with the version of pg and what stands between your application and the database, such as a connection pooler.',
        },
      ],
    },
  );
}

/** Runs a statement for which {@link canFetchRowTexts} is true. When the answer is not complete, it closes the connection, because pg could give each later answer to the wrong statement. */
export async function fetchRowTexts(
  client: ClientBase,
  config: QueryConfig,
): Promise<RowTextsAnswer> {
  // Made on first use, because an application may mock `pg` in its tests with a `Client` that has no `Query`.
  rowTextsQueryClass ??= createRowTextsQueryClass();
  const Query = rowTextsQueryClass;
  // The promise gives the query and not the rows, because pg keeps the query and its callback in memory until a full garbage collection when a `query_timeout` is set. See docs/reference/freeing-query-memory.md.
  const { query, result } = await new Promise<{ query: RowTextsQuery; result: QueryResult }>(
    (resolve, reject) => {
      const query: RowTextsQuery = new Query(config, (error, result) => {
        if (error) reject(error);
        else {
          resolve({
            query,
            result: blindCast<QueryResult, 'pg gives a result when it gives no error'>(result),
          });
        }
      });
      client.query(query);
    },
  ).catch((error: unknown) => {
    // As pg does for a query that it makes a promise for: the stack leads to the caller and not to the socket.
    if (error instanceof Error) Error.captureStackTrace(error);
    throw error;
  });
  const answer = query.takeAnswer(result);
  if (answer === undefined) {
    markClientAbandoned(client);
    destroySocket(client);
    throw answerNotReceivedError();
  }
  return answer;
}
