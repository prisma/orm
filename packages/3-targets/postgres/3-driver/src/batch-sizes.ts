const FIRST_AUTO_BATCH_SIZE = 100;
const MAX_AUTO_BATCH_SIZE = 5000;
const TARGET_AUTO_BATCH_BYTES = 4 * 1024 * 1024;
const TARGET_AUTO_BATCH_MILLISECONDS = 1000;

type Rows = readonly Readonly<Record<string, unknown>>[];

/** Decides how many rows one cursor asks for with each request. */
export interface BatchSizer {
  readonly first: number;
  /** Takes note of a batch and of how long it took to arrive. Call it before the caller gets the rows, because it may change them. */
  readonly batchArrived: (batch: Rows, waitedMilliseconds: number) => void;
  /** The size of the batch that follows, once the caller has used up the last one. `workedMilliseconds` is how long that took. */
  readonly next: (workedMilliseconds: number) => number;
}

/** With a number, every batch has that many rows. With `'auto'`, the first batch has 100 rows, and each later one at most as many as have already arrived. So when a loop stops early, the database has sent at most 100 rows or twice as many as the loop received, whichever is more. A batch of more than 100 rows also aims to take no longer than a second, because nothing goes over the connection while the loop works on it, and a load balancer may close a connection that is silent for minutes. The shortest wait so far counts as the round trip, and not as time that the rows took, because smaller batches would only repeat it. The time alone never asks for fewer than 100 rows. */
export function createBatchSizer(batchSize: number | 'auto'): BatchSizer {
  if (batchSize !== 'auto') {
    return { first: batchSize, batchArrived: () => {}, next: () => batchSize };
  }
  let arrived = 0;
  let shortestWait = Number.POSITIVE_INFINITY;
  let last = { rows: 0, bytes: 0, waited: 0 };
  return {
    first: FIRST_AUTO_BATCH_SIZE,
    batchArrived: (batch, waited) => {
      arrived += batch.length;
      shortestWait = Math.min(shortestWait, waited);
      last = { rows: batch.length, bytes: approximateBytes(batch), waited };
    },
    next: (worked) => {
      const rowsInBytes = Math.floor((TARGET_AUTO_BATCH_BYTES * last.rows) / last.bytes);
      const rowsInTime = Math.floor(
        (TARGET_AUTO_BATCH_MILLISECONDS * last.rows) / (last.waited - shortestWait + worked),
      );
      return Math.max(
        1,
        Math.min(
          arrived,
          MAX_AUTO_BATCH_SIZE,
          rowsInBytes,
          Math.max(FIRST_AUTO_BATCH_SIZE, rowsInTime),
        ),
      );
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
