import { AsyncIterableResult, resultOf } from '../src/execution/async-iterable-result';
import type { RowsEnd } from '../src/execution/first-read-rows';
import { type OnCloseError, type RowResult, RowsReader } from '../src/execution/rows-reader';

export const done = { done: true, value: undefined };
export const row = (value: number) => ({ done: false, value });
export const consumedError = { code: 'RUNTIME.ITERATOR_CONSUMED' };

export interface SourceOptions {
  readonly rowFailure?: Error;
  readonly returnFailure?: Error;
}

type Rows<Row> = AsyncIterableResult<Row> | readonly Row[];

/** Makes a result with the constructor: from a function that gives rows, one that opens something for them, or one that may refuse them. */
export function firstRead<Row>(
  getRows: () => Rows<Row>,
  options?: { assertCanRead(): void },
): AsyncIterableResult<Row>;
export function firstRead<Row, Resource>(
  getRows: (resource: Resource) => Rows<Row>,
  options: { open(): Promise<Resource>; close?(resource: Resource, end: RowsEnd): Promise<void> },
): AsyncIterableResult<Row>;
export function firstRead<Row>(
  getRows: (resource?: unknown) => Rows<Row>,
  options?: {
    assertCanRead?(): void;
    open?(): Promise<unknown>;
    close?(resource: unknown, end: RowsEnd): Promise<void>;
  },
): AsyncIterableResult<Row> {
  const { assertCanRead, open, close } = options ?? {};
  if (assertCanRead !== undefined) {
    return new AsyncIterableResult(() => ({ rows: () => getRows(), assertCanRead }));
  }
  if (open === undefined) return new AsyncIterableResult(() => getRows());
  return new AsyncIterableResult(async () => {
    const resource = await open();
    return {
      rows: () => getRows(resource),
      close: close === undefined ? undefined : (end) => close(resource, end),
    };
  });
}

/** The rows 1 and 2, and a trace of how they are read. */
export function source(trace: string[], { rowFailure, returnFailure }: SourceOptions = {}) {
  let next = 1;
  class Source extends RowsReader<number> {
    async readAll<Out>(map: (value: number) => Out, onCloseError?: OnCloseError): Promise<Out[]> {
      trace.push('read whole');
      if (rowFailure) throw rowFailure;
      try {
        return [map(1), map(2)];
      } catch (error) {
        if (returnFailure) onCloseError?.(returnFailure);
        throw error;
      }
    }
    async next(): Promise<RowResult<number>> {
      trace.push('next');
      if (rowFailure) throw rowFailure;
      return next > 2 ? { done: true, value: undefined } : { done: false, value: next++ };
    }
    async stop() {
      trace.push('returned');
      if (returnFailure) throw returnFailure;
    }
    async throw(error: unknown): Promise<never> {
      trace.push('threw');
      throw error;
    }
  }
  return resultOf(new Source());
}

export interface ResourceTestOptions extends SourceOptions {
  readonly openFailure?: Error;
  readonly getRowsFailure?: Error;
  readonly closeFailure?: Error;
}

export function withResource(options: ResourceTestOptions = {}) {
  const trace: string[] = [];
  const result = firstRead(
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
  const result = firstRead(() => {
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
