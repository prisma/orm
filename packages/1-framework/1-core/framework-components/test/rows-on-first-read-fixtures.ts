import { AsyncIterableResult } from '../src/execution/async-iterable-result';
import { callCloseErrorHandler, RowSource } from '../src/execution/row-source';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';

export const done = { done: true, value: undefined };
export const row = (value: number) => ({ done: false, value });
export const consumedError = { code: 'RUNTIME.ITERATOR_CONSUMED' };

export interface SourceOptions {
  readonly rowFailure?: Error;
  readonly returnFailure?: Error;
}

export function assertRowSource<Row>(
  rows: AsyncGenerator<Row, void, unknown>,
): asserts rows is RowSource<Row> {
  if (!(RowSource in rows)) throw new Error('not a row source');
}

/** The rows 1 and 2, and a trace of how they are read. */
export function source(trace: string[], { rowFailure, returnFailure }: SourceOptions = {}) {
  let next = 1;
  const rows = {
    async [RowSource]<Out>(map: (value: number) => Out): Promise<Out[]> {
      trace.push('read whole');
      if (rowFailure) throw rowFailure;
      try {
        return [map(1), map(2)];
      } catch (error) {
        if (returnFailure) callCloseErrorHandler(map, returnFailure);
        throw error;
      }
    },
    async next() {
      trace.push('next');
      if (rowFailure) throw rowFailure;
      return next > 2
        ? { done: true as const, value: undefined }
        : { done: false as const, value: next++ };
    },
    async return() {
      trace.push('returned');
      if (returnFailure) throw returnFailure;
      return { done: true as const, value: undefined };
    },
    async throw(error: unknown): Promise<never> {
      trace.push('threw');
      throw error;
    },
    [Symbol.asyncIterator]() {
      return this;
    },
    async [Symbol.asyncDispose]() {},
  };
  return new AsyncIterableResult<number>(rows);
}

export interface ResourceTestOptions extends SourceOptions {
  readonly openFailure?: Error;
  readonly getRowsFailure?: Error;
  readonly closeFailure?: Error;
}

export function withResource(options: ResourceTestOptions = {}) {
  const trace: string[] = [];
  const result = rowsOnFirstRead(
    (name: string) => {
      trace.push(`rows of ${name}`);
      if (options.getRowsFailure) throw options.getRowsFailure;
      return source(trace, options);
    },
    {
      open: async () => {
        trace.push('open');
        if (options.openFailure) throw options.openFailure;
        return 'session';
      },
      close: async (name, end) => {
        const error = end.outcome === 'failed' ? `: ${(end.error as Error).message}` : '';
        trace.push(`close ${name} ${end.outcome}${error}`);
        if (options.closeFailure) throw options.closeFailure;
      },
    },
  );
  return { result, trace };
}

export function withoutResource(options: SourceOptions = {}) {
  const trace: string[] = [];
  const result = rowsOnFirstRead(() => {
    trace.push('rows');
    return source(trace, options);
  });
  return { result, trace };
}

export const iteratorOf = <Row>(rows: AsyncIterable<Row>) => {
  const iterator = rows[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    return: async () => iterator.return?.(),
    throw: async (error: unknown) => iterator.throw?.(error),
  };
};

export const collect = async (rows: AsyncIterable<number>) => {
  const read: number[] = [];
  for await (const value of rows) read.push(value);
  return read;
};
