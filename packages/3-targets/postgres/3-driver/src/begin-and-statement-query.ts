import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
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

/**
 * What this object has seen of the server's answers to a `BEGIN` and one statement.
 *
 * - `expected`: all of them, and they are the ones PostgreSQL gives. The `BEGIN` and the statement were answered, or the server refused one of them. Or pg could not send the statement, and the `BEGIN` alone was answered.
 * - `unexpected`: one that PostgreSQL would not give: one has still not come when the server reports that it has finished the message, or one comes twice or in the wrong order. Something between the driver and the server changed them, or pg sent the two in two messages. The statement may then have run outside the transaction, and pg may give each later answer to the wrong statement.
 * - `incomplete`: not all of them so far. This can still change after a timeout, because pg passes later answers to this object.
 */
export type SeenAnswers = 'expected' | 'unexpected' | 'incomplete';

export interface BeginAndStatementQuery {
  readonly seenAnswers: SeenAnswers;
  readonly beginConfirmed: boolean;
  /** pg has sent this object, and not a copy of it, which would lack the `BEGIN`. */
  readonly submitted: boolean;
  runOn(client: ClientBase): Promise<QueryResult>;
}

type BeginAndStatementQueryClass = new (
  begin: string,
  statement: QueryConfig,
) => BeginAndStatementQuery;

const UNNAMED = '';
const NO_VALUES: BindConfig = {};

/** The methods of pg that a {@link BeginAndStatementQuery} calls or overrides. */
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

type PgQueryClass = new (config: QueryConfig & { readonly queryMode: 'extended' }) => PgQuery;

function isPgQueryClass(value: unknown): value is PgQueryClass {
  return typeof value === 'function' && hasMethods(value.prototype, QUERY_METHODS);
}

/** The class of the query objects that pg's client makes. `@types/pg` doesn't declare it on `Client`. It is not taken from the exports of pg, because an application may mock `pg` in its tests with the real `Client` and without `Query`. */
function pgQueryClass(): PgQueryClass | undefined {
  const queryClass: unknown = Reflect.get(Client, 'Query');
  return isPgQueryClass(queryClass) ? queryClass : undefined;
}

/** Whether this version of pg has the methods that a {@link BeginAndStatementQuery} needs. The application chooses the version. */
export function hasMethodsForBeginAndStatement(client: ClientBase): boolean {
  return (
    'connection' in client &&
    hasMethods(client.connection, CONNECTION_METHODS) &&
    pgQueryClass() !== undefined
  );
}

/**
 * A query object that sends a `BEGIN` and a statement in one message. The server gets one `Sync` after both, so it runs the statement only when the `BEGIN` succeeded. Only pg's own code may get this object: a copy of it would lack the `BEGIN`.
 *
 * It extends pg's own query object, so that whatever else pg's client asks of a query is there.
 */
function createBeginAndStatementQueryClass(): BeginAndStatementQueryClass {
  const OwnQueryOfPg = pgQueryClass();
  if (OwnQueryOfPg === undefined) {
    throw new InvariantError(
      'the driver tried to send BEGIN and a statement together, which the installed version of pg does not support',
    );
  }

  return class extends OwnQueryOfPg implements BeginAndStatementQuery {
    readonly #begin: string;
    #submitted = false;
    #submitting = false;
    /** pg found a value of the statement that it cannot send, when the `BEGIN` was already on its way. */
    #onlyBeginSent = false;
    #beginConfirmed = false;
    #statementAnswered = false;
    #refused = false;
    #readyForQuery = false;
    #hasUnexpectedAnswer = false;

    constructor(begin: string, statement: QueryConfig) {
      super({ ...statement, queryMode: 'extended' });
      this.#begin = begin;
    }

    get seenAnswers(): SeenAnswers {
      if (this.#hasUnexpectedAnswer) return 'unexpected';
      if (this.#refused) return 'expected';
      if (!this.#readyForQuery) return 'incomplete';
      const complete = this.#beginConfirmed && (this.#statementAnswered || this.#onlyBeginSent);
      return complete ? 'expected' : 'unexpected';
    }

    get submitted(): boolean {
      return this.#submitted;
    }

    get beginConfirmed(): boolean {
      return this.#beginConfirmed;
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
      if (answersBegin && !this.#beginConfirmed) {
        this.#beginConfirmed = true;
        return;
      }
      if (answersBegin || !this.#beginConfirmed || this.#statementAnswered) {
        this.#hasUnexpectedAnswer = true;
        return;
      }
      this.#statementAnswered = true;
      super.handleCommandComplete(message, connection);
    }

    override handleEmptyQuery(connection: Connection): void {
      if (!this.#beginConfirmed || this.#statementAnswered) this.#hasUnexpectedAnswer = true;
      this.#statementAnswered = true;
      super.handleEmptyQuery(connection);
    }

    override handleError(error: Error, connection: Connection): void {
      if (this.#submitting) this.#onlyBeginSent = true;
      else if (isPostgresError(error)) this.#refused = true;
      super.handleError(error, connection);
    }

    override handleReadyForQuery(connection: Connection): void {
      this.#readyForQuery = true;
      super.handleReadyForQuery(connection);
    }
  };
}

let beginAndStatementQueryClass: BeginAndStatementQueryClass | undefined;

export function createBeginAndStatementQuery(
  begin: string,
  statement: QueryConfig,
): BeginAndStatementQuery {
  // Made on first use, because an application may mock `pg` in its tests with a `Client` that has no `Query`.
  beginAndStatementQueryClass ??= createBeginAndStatementQueryClass();
  return new beginAndStatementQueryClass(begin, statement);
}
