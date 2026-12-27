import { blindCast } from '@internal/utils/casts';
import { isThenable } from '@internal/utils/promise';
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

function isResult(value: unknown): value is QueryResult {
  return typeof value === 'object' && value !== null && 'rows' in value;
}

const UNNAMED = '';
const NO_VALUES: BindConfig = {};

/**
 * A query object that sends a `BEGIN`, and with it the statement in `statement` when there is one, in one message. The server gets one `Sync` after both, so it runs the statement only when the `BEGIN` succeeded.
 *
 * A tracing library may wrap the client's `query()` and look at this object, which is why it has `text` and `name`. `text` can be replaced, as Datadog does to add a comment. The empty name stands for PostgreSQL's unnamed statement, and keeps OpenTelemetry from copying the object to add one. The values are deliberately out of reach: a plain copy loses `submit`, and without the values the server refuses it, so the statement can't run outside the transaction.
 */
export class QueryAfterBegin {
  /** pg called `submit`, so this object and not a copy went out. */
  submitted = false;
  /** The server started the transaction. */
  beginAnswered = false;
  /** The server answered something else where the `BEGIN` should have been. */
  answeredOtherwise = false;
  /** Set by pg from the callback `runOn` passes. A tracing library may wrap it. */
  callback: Callback | undefined;
  /** Set by pg on a client that reads results as binary. */
  binary: boolean | undefined;
  readonly #begin: string;
  readonly #statement: QueryConfig | undefined;
  #running: RunningQuery | undefined;

  constructor(begin: string, statement?: QueryConfig) {
    this.#begin = begin;
    this.#statement = statement;
  }

  get text(): string {
    return this.#statement?.text ?? this.#begin;
  }

  get name(): string {
    return UNNAMED;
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
      // pg's client accepts a query object together with a callback, which its types leave out. It answers with the object. Whoever replaced its query() may ignore the callback and answer with a promise of a result.
      const answer: unknown = Reflect.apply(client.query, client, [this, callback]);
      if (isThenable(answer)) {
        Promise.resolve(answer).then((settled: unknown) => {
          if (settled !== this && isResult(settled)) resolve(settled);
        }, reject);
      }
    });
  }

  submit(connection: Connection): Error | null | undefined {
    const config: QueryConfig =
      this.#statement === undefined ? { text: this.text } : { ...this.#statement, text: this.text };
    const running = blindCast<RunningQuery, 'pg runs its own query objects by these methods'>(
      new Query(
        Object.assign(config, { queryMode: 'extended', binary: this.binary }),
        undefined,
        (error, result) =>
          this.callback?.(error, blindCast<QueryResult, 'pg names its result builder'>(result)),
      ),
    );
    this.#running = running;
    this.submitted = true;
    if (this.#statement === undefined) return running.submit(connection);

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
    if (this.beginAnswered) {
      this.#running?.handleCommandComplete(message, connection);
      return;
    }
    if (message.text === 'BEGIN') this.beginAnswered = true;
    else this.answeredOtherwise = true;
    if (this.#statement === undefined) this.#running?.handleCommandComplete(message, connection);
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
