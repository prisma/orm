import { blindCast } from '@internal/utils/casts';
import { AsyncIterableResult, takeRows } from './async-iterable-result';
import {
  iteratorConsumedError,
  noMoreRows,
  ReadQueue,
  type RowResult,
  RowSource,
  readAll,
} from './row-source';

type Rows<Row> = AsyncIterableResult<Row> | readonly Row[];

interface Holding<Held> {
  /** Called on the first read, before `rows`. When it rejects, so does that read, and `close` is not called. */
  open(): Promise<Held>;
  /** Called once when the last row was read, the caller stopped or anything failed after `open`, which `failure` then holds. The caller gets that first failure, and otherwise what `close` rejects with. */
  close?(held: Held, failure?: { readonly error: unknown }): Promise<void>;
}

function isArray<Row>(rows: Rows<Row>): rows is readonly Row[] {
  return Array.isArray(rows);
}

function sourceOf<Row>(rows: Rows<Row>): AsyncGenerator<Row, void, unknown> {
  return isArray(rows) ? new ArrayRows(rows) : takeRows(rows);
}

class ArrayRows<Row> implements RowSource<Row> {
  readonly #rows: IterableIterator<Row>;

  constructor(rows: readonly Row[]) {
    this.#rows = rows.values();
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    const read: Out[] = [];
    for (const row of this.#rows) read.push(map(row));
    return read;
  }

  async next(): Promise<RowResult<Row>> {
    const next = this.#rows.next();
    return next.done === true ? noMoreRows : next;
  }

  async return(): Promise<RowResult<Row>> {
    this.#rows.return?.();
    return noMoreRows;
  }

  async throw(error: unknown): Promise<RowResult<Row>> {
    throw error;
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {}
}

/** Adds nothing to a read but the first call of `open`: the rows queue overlapping reads and end by themselves. */
class OpenedRows<Row> implements RowSource<Row> {
  #open: (() => Rows<Row>) | undefined;
  #rows: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(open: () => Rows<Row>) {
    this.#open = open;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    if (this.#open === undefined) throw iteratorConsumedError('iterator');
    return readAll(this.#opened(this.#open), map);
  }

  next(): Promise<RowResult<Row>> {
    if (this.#rows !== undefined) return this.#rows.next();
    if (this.#open === undefined) return Promise.resolve(noMoreRows);
    try {
      this.#rows = this.#opened(this.#open);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#rows.next();
  }

  async return(): Promise<RowResult<Row>> {
    this.#open = undefined;
    await this.#rows?.return();
    return noMoreRows;
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    this.#open = undefined;
    return this.#rows?.throw(error) ?? Promise.reject(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  // Opened once, so that no read can send the statement again.
  #opened(open: () => Rows<Row>): AsyncGenerator<Row, void, unknown> {
    this.#open = undefined;
    return sourceOf(open());
  }
}

interface Held<Resource, Row> {
  readonly resource: Resource;
  rows: AsyncGenerator<Row, void, unknown> | undefined;
}

class HeldRows<Resource, Row> implements RowSource<Row> {
  readonly #rowsOf: (held: Resource) => Rows<Row>;
  readonly #holding: Holding<Resource>;
  readonly #queue = new ReadQueue<Row>();
  #started = false;
  #held: Held<Resource, Row> | undefined;

  constructor(rowsOf: (held: Resource) => Rows<Row>, holding: Holding<Resource>) {
    this.#rowsOf = rowsOf;
    this.#holding = holding;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    if (this.#started) throw iteratorConsumedError('iterator');
    this.#started = true;
    const held = await this.#holding.open();
    this.#held = { resource: held, rows: undefined };
    let read: Out[];
    try {
      read = await readAll(sourceOf(this.#rowsOf(held)), map);
    } catch (error) {
      return this.#endAfter(error);
    }
    await this.#end();
    return read;
  }

  next(): Promise<RowResult<Row>> {
    return this.#queue.run(this.#read);
  }

  return(): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      this.#started = true;
      try {
        await this.#held?.rows?.return();
      } catch (error) {
        return this.#endAfter(error);
      }
      await this.#end();
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      this.#started = true;
      await this.#held?.rows?.throw(error).catch(() => undefined);
      return this.#endAfter(error);
    });
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => {
    if (!this.#started) return this.#start();
    const rows = this.#held?.rows;
    return rows === undefined ? noMoreRows : rows.next().then(this.#pass, this.#fail);
  };

  async #start(): Promise<RowResult<Row>> {
    this.#started = true;
    const resource = await this.#holding.open();
    const held: Held<Resource, Row> = { resource, rows: undefined };
    this.#held = held;
    try {
      held.rows = sourceOf(this.#rowsOf(resource));
    } catch (error) {
      return this.#endAfter(error);
    }
    return held.rows.next().then(this.#pass, this.#fail);
  }

  readonly #pass = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> =>
    result.done === true ? this.#end().then(() => noMoreRows) : result;

  readonly #fail = (error: unknown): Promise<never> => this.#endAfter(error);

  async #endAfter(error: unknown): Promise<never> {
    await this.#end({ error }).catch(() => undefined);
    throw error;
  }

  async #end(failure?: { readonly error: unknown }): Promise<void> {
    const held = this.#held;
    this.#held = undefined;
    if (held !== undefined) await this.#holding.close?.(held.resource, failure);
  }
}

/**
 * A result whose rows are opened on its first read: `rows` is called then, once, and never when the caller stops before. When it throws, that read rejects. An awaited result takes the rows of the one it opens in one call.
 *
 * With `holding`, that read first waits for `open`, and `rows` gets what it resolved to. `close` gives it back when the reading has ended, however it ended. `rows` stays a function of its own because a promise can't hold a result: it would read the rows of it.
 */
export function rowsOnFirstRead<Row>(
  rows: () => AsyncIterableResult<Row> | readonly Row[],
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Held>(
  rows: (held: Held) => AsyncIterableResult<Row> | readonly Row[],
  holding: {
    open(): Promise<Held>;
    close?(held: Held, failure?: { readonly error: unknown }): Promise<void>;
  },
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Held>(
  rows: (held: Held) => Rows<Row>,
  holding?: Holding<Held>,
): AsyncIterableResult<Row> {
  return new AsyncIterableResult(
    holding === undefined
      ? new OpenedRows(blindCast<() => Rows<Row>, 'without holding, rows takes nothing'>(rows))
      : new HeldRows(rows, holding),
  );
}
