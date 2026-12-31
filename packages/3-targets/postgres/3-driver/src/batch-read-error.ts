type Row = Record<string, unknown>;

/** Carries the rows of a batch that arrived before it failed, if any, to where they are handed over. */
export class BatchReadError extends Error {
  readonly arrivedRows: readonly Row[];

  constructor(arrivedRows: readonly Row[], cause: unknown) {
    super('Reading rows through a cursor failed.', { cause });
    this.arrivedRows = arrivedRows;
  }
}

/** Yields the rows, then throws the error. It also throws when the caller stops early: the statement has failed, and the caller would otherwise believe that what it wrote is stored. */
export async function* rowsThenError(
  rows: readonly Row[],
  error: unknown,
): AsyncGenerator<Row, void, unknown> {
  try {
    yield* rows;
  } finally {
    rethrow(error);
  }
}

function rethrow(error: unknown): never {
  throw error;
}
