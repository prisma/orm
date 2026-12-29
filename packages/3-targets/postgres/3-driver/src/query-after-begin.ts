import { blindCast } from '@internal/utils/casts';
import {
  type BindConfig,
  type ClientBase,
  type Connection,
  Query,
  type QueryConfig,
  type QueryResult,
} from 'pg';

type Callback = (error: Error | null | undefined, result?: QueryResult) => void;

/** The methods pg's client calls on the query it runs. `@types/pg` declares only `submit`. */
interface RunningQuery {
  submit(connection: Connection): Error | null | undefined;
  handleRowDescription(message: unknown): void;
  handleDataRow(message: unknown): void;
  handlePortalSuspended(connection: Connection): void;
  handleEmptyQuery(connection: Connection): void;
  handleCommandComplete(message: { readonly text?: string }, connection: Connection): void;
  handleCopyInResponse(connection: Connection): void;
  handleCopyData(message: unknown, connection: Connection): void;
  handleError(error: Error, connection: Connection): void;
  handleReadyForQuery(connection: Connection): void;
}

const UNNAMED = '';
const NO_VALUES: BindConfig = {};

/**
 * A query object that sends a `BEGIN` and a statement in one message. The server gets one `Sync` after both, so it runs the statement only when the `BEGIN` succeeded. Only pg's own code may get this object: a copy of it would lack the `BEGIN`.
 */
export class QueryAfterBegin {
  readonly #begin: string;
  readonly #statement: QueryConfig;
  #running: RunningQuery | undefined;
  #beginAnswered = false;
  #answeredOtherwise = false;
  /** Set by pg from the callback `runOn` passes, and replaced by pg when a `query_timeout` applies. */
  callback: Callback | undefined;
  /** Set by pg on a client that reads results as binary. */
  binary: boolean | undefined;

  constructor(begin: string, statement: QueryConfig) {
    this.#begin = begin;
    this.#statement = statement;
  }

  /** pg put the message on the wire. */
  get submitted(): boolean {
    return this.#running !== undefined;
  }

  /** The server started the transaction. */
  get beginAnswered(): boolean {
    return this.#beginAnswered;
  }

  /** The server answered something else where the `BEGIN` should have been. */
  get answeredOtherwise(): boolean {
    return this.#answeredOtherwise;
  }

  runOn(client: ClientBase): Promise<QueryResult> {
    return new Promise((resolve, reject) => {
      const callback: Callback = (error, result) => {
        if (error) reject(error);
        else {
          resolve(
            blindCast<QueryResult, 'pg gives its callback a result when it gives no error'>(result),
          );
        }
      };
      // pg's client accepts a query object together with a callback, which its types leave out.
      Reflect.apply(client.query, client, [this, callback]);
    });
  }

  submit(connection: Connection): Error | null | undefined {
    const config = { ...this.#statement, queryMode: 'extended', binary: this.binary };
    const running = blindCast<RunningQuery, 'pg runs its own query objects by these methods'>(
      new Query(config, undefined, (error, result) =>
        this.callback?.(error, blindCast<QueryResult, 'pg names its result builder'>(result)),
      ),
    );
    this.#running = running;

    connection.stream.cork?.();
    try {
      connection.parse({ text: this.#begin, name: UNNAMED, types: [] }, true);
      connection.bind(NO_VALUES, true);
      connection.execute({}, true);
      return running.submit(connection);
    } finally {
      connection.stream.uncork?.();
    }
  }

  handleCommandComplete(message: { readonly text?: string }, connection: Connection): void {
    if (this.#beginAnswered) this.#running?.handleCommandComplete(message, connection);
    else if (message.text === 'BEGIN') this.#beginAnswered = true;
    else this.#answeredOtherwise = true;
  }

  // pg reports an error of a query it never submitted, as on a client that was closed, to the query as well.
  handleError(error: Error, connection: Connection): void {
    if (this.#running === undefined) this.callback?.(error);
    else this.#running.handleError(error, connection);
  }

  handleRowDescription(message: unknown): void {
    this.#running?.handleRowDescription(message);
  }

  handleDataRow(message: unknown): void {
    this.#running?.handleDataRow(message);
  }

  handlePortalSuspended(connection: Connection): void {
    this.#running?.handlePortalSuspended(connection);
  }

  handleEmptyQuery(connection: Connection): void {
    this.#running?.handleEmptyQuery(connection);
  }

  handleCopyInResponse(connection: Connection): void {
    this.#running?.handleCopyInResponse(connection);
  }

  handleCopyData(message: unknown, connection: Connection): void {
    this.#running?.handleCopyData(message, connection);
  }

  handleReadyForQuery(connection: Connection): void {
    this.#running?.handleReadyForQuery(connection);
  }
}
