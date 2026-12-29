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
const ANSWER_METHODS = ['then', 'catch', 'finally'] as const;

/** What the object knows, under a symbol and not enumerable, so that a copy lacks it and a Proxy or an object made from this one still reaches it. */
const state = Symbol('state');

interface State {
  readonly begin: string;
  readonly statement: QueryConfig | undefined;
  readonly answer: Promise<QueryResult>;
  /** Settles `answer`. pg calls the object, so the answer arrives also when whatever wraps `query()` drops the callback. */
  readonly settle: Callback;
  readonly fail: (error: unknown) => void;
  running: RunningQuery | undefined;
  submitted: boolean;
  beginAnswered: boolean;
  answeredOtherwise: boolean;
  failed: boolean;
  refused: boolean;
}

/** Settles the promise of `runOn` and calls the callback pg holds, which a tracing library may have wrapped to end its span. */
function answer(
  query: QueryAfterBegin,
  error: Error | null | undefined,
  result?: QueryResult,
): void {
  query[state].settle(error, result);
  query.callback?.(error, result);
}

/**
 * A query object that sends a `BEGIN`, and with it the statement in `statement` when there is one, in one message. The server gets one `Sync` after both, so it runs the statement only when the `BEGIN` succeeded.
 *
 * A tool that patches `query()` on pg's class may look at this object, copy it or use it as the answer, so it has what the config of a query and pg's answer to one have: `text`, `name`, `values`, and the methods of a promise. `text` and `values` can be replaced, as Datadog does to add a comment. The empty name stands for PostgreSQL's unnamed statement, and keeps OpenTelemetry from copying the object to add one. The values and the methods are not enumerable: a plain copy loses `submit`, and without the values the server refuses it, so the statement can't run outside the transaction. A plain copy of a `BEGIN` is an ordinary `BEGIN`.
 */
export class QueryAfterBegin {
  text: string;
  name: string = UNNAMED;
  /** Set by pg from the callback `runOn` passes. A tracing library may wrap it. */
  callback: Callback | undefined;
  /** Set by pg on a client that reads results as binary. */
  binary: boolean | undefined;
  declare readonly values: unknown[];
  declare readonly [state]: State;

  constructor(begin: string, statement?: QueryConfig) {
    this.text = statement?.text ?? begin;
    let resolve: (result: QueryResult) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<QueryResult>((onResult, onError) => {
      resolve = onResult;
      reject = onError;
    });
    const initial: State = {
      begin,
      statement,
      answer: promise,
      fail: (error) => {
        initial.failed = true;
        reject(error);
      },
      settle: (error, result) => {
        if (error) initial.fail(error);
        else {
          resolve(
            blindCast<QueryResult, 'pg gives its callback a result when it gives no error'>(result),
          );
        }
      },
      running: undefined,
      submitted: false,
      beginAnswered: false,
      answeredOtherwise: false,
      failed: false,
      refused: false,
    };
    Object.defineProperty(this, state, { value: initial });
    Object.defineProperty(this, 'values', {
      value: statement?.values ?? [],
      writable: true,
      configurable: true,
    });
    for (const method of ANSWER_METHODS) {
      Object.defineProperty(this, method, { value: promise[method].bind(promise) });
    }
  }

  /** pg called `submit`, so this object and not a copy went out. */
  get submitted(): boolean {
    return this[state].submitted;
  }

  /** The server started the transaction. */
  get beginAnswered(): boolean {
    return this[state].beginAnswered;
  }

  /** The server answered something else where the `BEGIN` should have been. */
  get answeredOtherwise(): boolean {
    return this[state].answeredOtherwise;
  }

  /** What wraps `query()` threw or rejected by itself, and not because the statement failed. */
  get refused(): boolean {
    return this[state].refused;
  }

  /** Gives the object to the client. A `BEGIN` by itself that is on its way gets the server's answer, whatever wraps `query()` does afterwards. */
  runOn(client: ClientBase): Promise<QueryResult> {
    const own = this[state];
    const refuse = (error: unknown) => {
      if (own.failed) return;
      own.refused = true;
      if (own.statement !== undefined || !own.submitted) own.fail(error);
    };
    // pg's client accepts a query object together with a callback, which its types leave out, and answers with the object. The callback is for a copy of the object. Whatever patched query() may also ignore both and answer with a promise of a result.
    try {
      const given: unknown = Reflect.apply(client.query, client, [this, own.settle]);
      if (given !== this && isThenable(given)) {
        Promise.resolve(given).then((settled: unknown) => {
          if (isResult(settled)) own.settle(undefined, settled);
        }, refuse);
      }
    } catch (error) {
      refuse(error);
    }
    return own.answer;
  }

  submit(connection: Connection): Error | null | undefined {
    const own = this[state];
    const config: QueryConfig =
      own.statement === undefined
        ? { text: this.text }
        : { ...own.statement, text: this.text, values: this.values };
    const running = blindCast<RunningQuery, 'pg runs its own query objects by these methods'>(
      new Query(
        Object.assign(config, { queryMode: 'extended', binary: this.binary }),
        undefined,
        (error, result) =>
          answer(this, error, blindCast<QueryResult, 'pg names its result builder'>(result)),
      ),
    );
    own.running = running;
    own.submitted = true;
    if (own.statement === undefined) return running.submit(connection);

    connection.stream.cork?.();
    try {
      connection.parse({ text: own.begin, name: UNNAMED, types: [] }, true);
      connection.bind(NO_VALUES, true);
      connection.execute({}, true);
      return running.submit(connection);
    } finally {
      connection.stream.uncork?.();
    }
  }

  handleCommandComplete(message: { readonly text?: string }, connection: Connection): void {
    if (this[state].beginAnswered) {
      this[state].running?.handleCommandComplete(message, connection);
      return;
    }
    if (message.text === 'BEGIN') this[state].beginAnswered = true;
    else this[state].answeredOtherwise = true;
    if (this[state].statement === undefined)
      this[state].running?.handleCommandComplete(message, connection);
  }

  // pg reports an error of a query it never submitted, as on a client that was closed, to the query as well.
  handleError(error: Error, connection: Connection): void {
    if (this[state].running === undefined) answer(this, error);
    else this[state].running.handleError(error, connection);
  }

  handleRowDescription(message: unknown): void {
    this[state].running?.handleRowDescription(message);
  }

  handleDataRow(message: unknown): void {
    this[state].running?.handleDataRow(message);
  }

  handlePortalSuspended(connection: Connection): void {
    this[state].running?.handlePortalSuspended(connection);
  }

  handleEmptyQuery(connection: Connection): void {
    this[state].running?.handleEmptyQuery(connection);
  }

  handleCopyInResponse(connection: Connection): void {
    this[state].running?.handleCopyInResponse(connection);
  }

  handleCopyData(message: unknown, connection: Connection): void {
    this[state].running?.handleCopyData(message, connection);
  }

  handleReadyForQuery(connection: Connection): void {
    this[state].running?.handleReadyForQuery(connection);
  }
}
