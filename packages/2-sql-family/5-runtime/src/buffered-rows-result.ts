import { AsyncIterableResult, runtimeError } from '@internal/framework-components/runtime';

const EMPTY_GENERATOR: AsyncGenerator<never, void, unknown> = {
  next: () => Promise.resolve({ done: true, value: undefined }),
  return: () => Promise.resolve({ done: true, value: undefined }),
  throw: (error: unknown) => Promise.reject(error),
  [Symbol.asyncIterator]() {
    return this;
  },
  [Symbol.asyncDispose]() {
    return Promise.resolve();
  },
};

async function collectGenerator<Row>(
  generator: AsyncGenerator<Row, void, unknown>,
): Promise<Row[]> {
  const out: Row[] = [];
  for await (const item of generator) {
    out.push(item);
  }
  return out;
}

/**
 * SQL-family `AsyncIterableResult` specialization that avoids allocating an
 * async generator when consumed via `toArray()` / `await` / `first()`, and can
 * read buffered rows directly without per-row generator turns.
 */
export class BufferedRowsResult<Row> extends AsyncIterableResult<Row> {
  readonly #createGenerator: () => AsyncGenerator<Row, void, unknown>;
  readonly #readAll: (() => Promise<Row[]>) | undefined;
  #consumedBy: 'bufferedArray' | 'iterator' | undefined;
  #bufferedArrayPromise: Promise<Row[]> | undefined;

  constructor(
    createGenerator: () => AsyncGenerator<Row, void, unknown>,
    readAll?: () => Promise<Row[]>,
  ) {
    super(EMPTY_GENERATOR);
    this.#createGenerator = createGenerator;
    this.#readAll = readAll;
  }

  override [Symbol.asyncIterator](): AsyncIterator<Row> {
    if (this.#consumedBy !== undefined) {
      throw runtimeError(
        'RUNTIME.ITERATOR_CONSUMED',
        `AsyncIterableResult iterator has already been consumed via ${this.#consumedBy === 'bufferedArray' ? 'toArray()/then()' : 'for-await loop'}. Each AsyncIterableResult can only be iterated once.`,
        {
          consumedBy: this.#consumedBy,
          suggestion:
            this.#consumedBy === 'bufferedArray'
              ? 'If you need to iterate multiple times, store the results from toArray() in a variable and reuse that.'
              : 'If you need to iterate multiple times, use toArray() to collect all results first.',
        },
      );
    }
    this.#consumedBy = 'iterator';
    return this.#createGenerator();
  }

  override toArray(): Promise<Row[]> {
    if (this.#consumedBy === 'iterator') {
      return Promise.reject(
        runtimeError(
          'RUNTIME.ITERATOR_CONSUMED',
          'AsyncIterableResult iterator has already been consumed via for-await loop. Each AsyncIterableResult can only be iterated once.',
          {
            consumedBy: this.#consumedBy,
            suggestion:
              'The iterator was already consumed by a for-await loop. Use toArray() or await the result before iterating.',
          },
        ),
      );
    }

    if (this.#bufferedArrayPromise !== undefined) {
      return this.#bufferedArrayPromise;
    }

    this.#consumedBy = 'bufferedArray';
    const readAll = this.#readAll;
    try {
      this.#bufferedArrayPromise =
        readAll !== undefined
          ? Promise.resolve(readAll())
          : collectGenerator(this.#createGenerator());
    } catch (error) {
      this.#bufferedArrayPromise = Promise.reject(error);
    }
    return this.#bufferedArrayPromise;
  }
}
