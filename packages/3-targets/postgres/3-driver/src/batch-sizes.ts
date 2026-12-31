const FIRST_AUTO_BATCH_SIZE = 100;
const MAX_AUTO_BATCH_SIZE = 1000;
const TARGET_AUTO_BATCH_BYTES = 4 * 1024 * 1024;

type Rows = readonly Readonly<Record<string, unknown>>[];

/** Decides how many rows one cursor asks for with each request. */
export interface BatchSizer {
  readonly first: number;
  /** The size of the batch that follows `batch`. Call it once for each batch, in order. */
  readonly next: (batch: Rows) => number;
}

/** With a number, every batch has that many rows. With `'auto'`, the first batch has 100 rows, and each later one at most as many as have already arrived. So when a loop stops early, the database has sent at most 100 rows or twice as many as the loop received, whichever is more. The maximum also limits how long a slow loop leaves the connection silent: a load balancer may close one after a minute, and 1,000 rows with 50 ms of work each take 50 seconds. */
export function createBatchSizer(batchSize: number | 'auto'): BatchSizer {
  if (batchSize !== 'auto') return { first: batchSize, next: () => batchSize };
  let arrived = 0;
  return {
    first: FIRST_AUTO_BATCH_SIZE,
    next: (batch) => {
      arrived += batch.length;
      const rowsInTarget = Math.floor(
        (TARGET_AUTO_BATCH_BYTES * batch.length) / approximateBytes(batch),
      );
      return Math.max(1, Math.min(arrived, MAX_AUTO_BATCH_SIZE, rowsInTarget));
    },
  };
}

/** Roughly the memory that the rows take. The driver gets every value as text, or as bytes from a client with `pg`'s option `binary`. */
function approximateBytes(rows: Rows): number {
  let length = 0;
  for (const row of rows) {
    for (const column in row) {
      const value = row[column];
      if (typeof value === 'string' || value instanceof Uint8Array) length += value.length;
    }
  }
  return length;
}
