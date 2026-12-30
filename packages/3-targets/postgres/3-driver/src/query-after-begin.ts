import { blindCast } from '@internal/utils/casts';
import {
  type BindConfig,
  Client,
  type ClientBase,
  type Connection,
  type QueryConfig,
  type QueryResult,
} from 'pg';

type Callback = (error: Error | null | undefined, result?: QueryResult) => void;

/** The parts of pg's own query object that this file uses. `@types/pg` declares only `submit`. */
interface PgQuery {
  callback: Callback | undefined;
  submit(connection: Connection): Error | null | undefined;
  handleEmptyQuery(connection: Connection): void;
  handleCommandComplete(message: { readonly text?: string }, connection: Connection): void;
  handleError(error: Error, connection: Connection): void;
  handleReadyForQuery(connection: Connection): void;
}

export interface QueryAfterBegin {
  /** pg put the message on the wire. */
  readonly submitted: boolean;
  /** The server started the transaction. */
  readonly beginAnswered: boolean;
  /** The server answered something else where the `BEGIN` should have been. */
  readonly answeredOtherwise: boolean;
  /** The server answered the statement, and not only the `BEGIN`. When pg reports the end of the message without it, the answers that follow belong to earlier statements than pg takes them for. */
  readonly statementAnswered: boolean;
  runOn(client: ClientBase): Promise<QueryResult>;
}

type QueryAfterBeginClass = new (begin: string, statement: QueryConfig) => QueryAfterBegin;

const UNNAMED = '';
const NO_VALUES: BindConfig = {};

/** The methods of pg that a {@link QueryAfterBegin} calls or overrides. */
const QUERY_METHODS = [
  'submit',
  'handleEmptyQuery',
  'handleCommandComplete',
  'handleError',
  'handleReadyForQuery',
];
const CONNECTION_METHODS = ['parse', 'bind', 'execute', 'sync'];

function hasMethods(target: unknown, names: readonly string[]): boolean {
  return (
    typeof target === 'object' &&
    target !== null &&
    names.every((name) => typeof Reflect.get(target, name) === 'function')
  );
}

function hasQueryMethods(queryClass: unknown): boolean {
  return typeof queryClass === 'function' && hasMethods(queryClass.prototype, QUERY_METHODS);
}

/** The class of the query objects that pg's client makes, which `@types/pg` doesn't declare on `Client`. Taken from there and not from pg's exports, because a test may replace pg by an object that has the real `Client` and no `Query`. */
function queryClassOfPg(): unknown {
  return Reflect.get(Client, 'Query');
}

/** Whether the client's pg still has the methods by which a `BEGIN` is sent with a statement. The application chooses its version of pg. */
export function takesQueryAfterBegin(client: ClientBase): boolean {
  return (
    'connection' in client &&
    hasMethods(client.connection, CONNECTION_METHODS) &&
    hasQueryMethods(queryClassOfPg())
  );
}

/**
 * A query object that sends a `BEGIN` and a statement in one message. The server gets one `Sync` after both, so it runs the statement only when the `BEGIN` succeeded. Only pg's own code may get this object: a copy of it would lack the `BEGIN`.
 *
 * It extends pg's own query object, so that whatever else pg's client asks of a query is there.
 */
function createQueryAfterBeginClass(): QueryAfterBeginClass {
  const OwnQueryOfPg = blindCast<
    new (
      config: QueryConfig & { readonly queryMode: 'extended' },
    ) => PgQuery,
    'pg exports the class of the query objects that its client makes'
  >(queryClassOfPg());

  return class extends OwnQueryOfPg implements QueryAfterBegin {
    readonly #begin: string;
    #submitted = false;
    #beginAnswered = false;
    #answeredOtherwise = false;
    #statementAnswered = false;

    constructor(begin: string, statement: QueryConfig) {
      super({ ...statement, queryMode: 'extended' });
      this.#begin = begin;
    }

    get submitted(): boolean {
      return this.#submitted;
    }

    get beginAnswered(): boolean {
      return this.#beginAnswered;
    }

    get answeredOtherwise(): boolean {
      return this.#answeredOtherwise;
    }

    get statementAnswered(): boolean {
      return this.#statementAnswered;
    }

    runOn(client: ClientBase): Promise<QueryResult> {
      return new Promise((resolve, reject) => {
        const callback: Callback = (error, result) => {
          if (error) reject(error);
          else {
            resolve(
              blindCast<QueryResult, 'pg gives its callback a result when it gives no error'>(
                result,
              ),
            );
          }
        };
        // pg's client accepts a query object together with a callback, which its types leave out.
        Reflect.apply(client.query, client, [this, callback]);
      });
    }

    override submit(connection: Connection): Error | null | undefined {
      this.#submitted = true;
      connection.stream.cork?.();
      try {
        connection.parse({ text: this.#begin, name: UNNAMED, types: [] }, true);
        connection.bind(NO_VALUES, true);
        connection.execute({}, true);
        return super.submit(connection);
      } finally {
        connection.stream.uncork?.();
      }
    }

    override handleCommandComplete(
      message: { readonly text?: string },
      connection: Connection,
    ): void {
      if (this.#beginAnswered) {
        this.#statementAnswered = true;
        super.handleCommandComplete(message, connection);
      } else if (message.text === 'BEGIN') this.#beginAnswered = true;
      else this.#answeredOtherwise = true;
    }

    override handleEmptyQuery(connection: Connection): void {
      this.#statementAnswered = true;
      super.handleEmptyQuery(connection);
    }
  };
}

let queryAfterBeginClass: QueryAfterBeginClass | undefined;

export function createQueryAfterBegin(begin: string, statement: QueryConfig): QueryAfterBegin {
  // Made on the first use, because a test may load this package with a stand-in for pg.
  queryAfterBeginClass ??= createQueryAfterBeginClass();
  return new queryAfterBeginClass(begin, statement);
}
