import { blindCast } from '@internal/utils/casts';
import {
  type BindConfig,
  Client,
  type ClientBase,
  type Connection,
  type QueryConfig,
  type QueryResult,
} from 'pg';
import { isPostgresError } from './normalize-error';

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
  /** pg put the message on the wire, and the server is not done with it. The wait can end before that. pg gives this object the answers that come later, too. */
  readonly answerPending: boolean;
  /**
   * The answers are not the ones PostgreSQL gives to a `BEGIN` and one statement: one is missing at the end of the message, comes twice or comes in the wrong place. Something between the driver and the server changed them, or pg sent the two apart. The statement may then have run outside the transaction, and pg may give each later answer to the wrong statement.
   *
   * As long as no answer came, this is false: PostgreSQL never runs the statement without the `BEGIN` before it in the same message.
   */
  readonly contradicted: boolean;
  readonly beginAnswered: boolean;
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
    /** pg reports a value that it cannot send while it submits the message. The server then gets the `BEGIN` alone. */
    #submitting = false;
    #statementSent = true;
    #beginAnswered = false;
    #statementAnswered = false;
    #refused = false;
    #ended = false;
    #contradicted = false;

    constructor(begin: string, statement: QueryConfig) {
      super({ ...statement, queryMode: 'extended' });
      this.#begin = begin;
    }

    get answerPending(): boolean {
      return this.#submitted && !this.#ended && !this.#refused;
    }

    get contradicted(): boolean {
      return this.#contradicted;
    }

    get beginAnswered(): boolean {
      return this.#beginAnswered;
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
      this.#submitting = true;
      connection.stream.cork?.();
      try {
        connection.parse({ text: this.#begin, name: UNNAMED, types: [] }, true);
        connection.bind(NO_VALUES, true);
        connection.execute({}, true);
        return super.submit(connection);
      } finally {
        this.#submitting = false;
        connection.stream.uncork?.();
      }
    }

    override handleCommandComplete(
      message: { readonly text?: string },
      connection: Connection,
    ): void {
      const answersBegin = message.text === 'BEGIN';
      if (answersBegin && !this.#beginAnswered) {
        this.#beginAnswered = true;
        return;
      }
      if (answersBegin || !this.#beginAnswered || this.#statementAnswered) {
        this.#contradicted = true;
        return;
      }
      this.#statementAnswered = true;
      super.handleCommandComplete(message, connection);
    }

    override handleEmptyQuery(connection: Connection): void {
      if (!this.#beginAnswered || this.#statementAnswered) this.#contradicted = true;
      this.#statementAnswered = true;
      super.handleEmptyQuery(connection);
    }

    override handleError(error: Error, connection: Connection): void {
      if (this.#submitting) this.#statementSent = false;
      else if (isPostgresError(error)) this.#refused = true;
      super.handleError(error, connection);
    }

    override handleReadyForQuery(connection: Connection): void {
      this.#ended = true;
      const complete = this.#beginAnswered && this.#statementAnswered;
      if (!complete && this.#statementSent && !this.#refused) this.#contradicted = true;
      super.handleReadyForQuery(connection);
    }
  };
}

let queryAfterBeginClass: QueryAfterBeginClass | undefined;

export function createQueryAfterBegin(begin: string, statement: QueryConfig): QueryAfterBegin {
  // Made on the first use, because a test may load this package with a stand-in for pg.
  queryAfterBeginClass ??= createQueryAfterBeginClass();
  return new queryAfterBeginClass(begin, statement);
}
