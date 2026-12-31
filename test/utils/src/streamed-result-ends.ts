/** What a driver connection, transaction or savepoint offers here. A structural copy of the SQL driver interfaces, which this package can't import. */
interface Queryable {
  query<Row>(request: { readonly sql: string }): AsyncIterable<Row>;
  execute(request: { readonly sql: string }): Promise<unknown>;
}
interface Transaction extends Queryable {
  commit(): Promise<void>;
  rollback(): Promise<void>;
  savepoint(name: string): Promise<Transaction>;
}
interface Connection extends Queryable {
  beginTransaction(): Promise<Transaction>;
  release(): Promise<void>;
  destroy(reason?: unknown): Promise<void>;
}
interface Driver extends Queryable {
  acquireConnection(): Promise<Connection>;
}

/** A statement whose rows a driver hands over while they arrive. */
export interface StreamedStatement {
  readonly sql: string;
  readonly rows: number;
  /** Whether all its rows have arrived a moment after the first was read. */
  readonly arrivesAtOnce: boolean;
  /** Whether it stores one row in `target` for each row it returns. */
  readonly writes: boolean;
  /** The code or SQLSTATE it fails with after its first rows, if it does. */
  readonly failsLateWith?: string;
  /** Whether its failure aborts the transaction around it, as on PostgreSQL. */
  readonly failureAbortsTransaction?: boolean;
}

/** Who ends the result before its reader has read the end. */
export const resultEnders = [
  'the reader, by reading on',
  'the reader, by stopping',
  'commit',
  'rollback',
  'release of a savepoint',
  'rollback to a savepoint',
  'release of the connection',
  'destroy of the connection',
] as const;
export type ResultEnder = (typeof resultEnders)[number];

/** How far the reader is at that moment. */
export const readerPositions = [
  'one row read',
  'all rows read',
  'the first read just called',
  'a loop that goes on reading',
] as const;
export type ReaderPosition = (typeof readerPositions)[number];

export interface ResultEndCase {
  readonly statement: StreamedStatement;
  readonly ender: ResultEnder;
  readonly reader: ReaderPosition;
}

interface Outcome {
  /** `ended`, or the code of the error. */
  readonly end: string;
  readonly rows: number;
}

const HANG_MILLIS = 8000;

function codeOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return String(Reflect.get(error, 'sqlState') ?? Reflect.get(error, 'code') ?? error.message);
}

async function inTime<T>(work: Promise<T>, hung: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(hung), HANG_MILLIS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Ends the result of a case as it says, on a connection of `driver`, and returns every way in which that broke the rules of a streamed result. The tables `target` and `marker`, with a column `n`, have to be empty. */
export async function faultsOfResultEnd(
  driver: Driver,
  { statement, ender, reader }: ResultEndCase,
): Promise<string[]> {
  const inTransaction = !ender.includes('connection') && !ender.includes('reader');
  const connection = await driver.acquireConnection();
  const transaction = inTransaction ? await connection.beginTransaction() : undefined;
  const on = ender.includes('savepoint')
    ? await transaction?.savepoint('sp_1')
    : (transaction ?? connection);
  if (on === undefined) throw new Error('No transaction');

  const rows = on.query<{ n: string }>({ sql: statement.sql })[Symbol.asyncIterator]();
  let read = 0;
  const readOn = async (upTo = Number.POSITIVE_INFINITY): Promise<Outcome> => {
    try {
      while (read < upTo) {
        const next = await rows.next();
        if (next.done) return { end: 'ended', rows: read };
        read += 1;
      }
      return { end: 'more', rows: read };
    } catch (error) {
      return { end: codeOf(error), rows: read };
    }
  };

  let underWay: Promise<Outcome> | undefined;
  let failedAtOnce: Outcome | undefined;
  if (reader === 'the first read just called') underWay = readOn();
  else if (reader === 'a loop that goes on reading') {
    const first = await inTime(readOn(1), { end: 'waits forever', rows: 0 });
    if (first.end === 'more') underWay = readOn();
    else failedAtOnce = first;
    await new Promise((resolve) => setImmediate(resolve));
  } else {
    const returned = statement.failsLateWith === undefined ? statement.rows : statement.rows - 1;
    const first = await inTime(readOn(reader === 'one row read' ? 1 : returned), {
      end: 'waits forever',
      rows: 0,
    });
    if (first.end !== 'more') failedAtOnce = first;
    // Time for a small result to arrive whole.
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  const endResult = async (): Promise<string> => {
    try {
      if (ender === 'the reader, by reading on') return (await readOn()).end;
      if (ender === 'the reader, by stopping') await rows.return?.();
      if (ender === 'commit' || ender === 'release of a savepoint')
        await transactionOf(on).commit();
      if (ender === 'rollback' || ender === 'rollback to a savepoint') {
        await transactionOf(on).rollback();
      }
      if (ender === 'release of the connection') await connection.release();
      if (ender === 'destroy of the connection') await connection.destroy();
      return 'ended';
    } catch (error) {
      return codeOf(error);
    }
  };
  const end = await inTime(endResult(), 'waits forever');

  const finish = async (): Promise<string> => {
    if (transaction !== undefined) {
      const savepointFailed = ender === 'release of a savepoint' && end !== 'ended';
      if (savepointFailed) await transactionOf(on).rollback();
      if (ender.includes('savepoint')) await transaction.commit();
      else if (ender === 'commit' && end !== 'ended') await transaction.rollback();
    }
    if (!ender.includes('connection')) await connection.release();
    await driver.execute({ sql: 'INSERT INTO marker VALUES (1)' });
    return 'ended';
  };
  // Before the reader reads on: nobody else may have to wait for it.
  const next = await inTime(finish().catch(codeOf), 'waits forever');
  const rest = await inTime(Promise.resolve(underWay ?? failedAtOnce ?? readOn()), {
    end: 'waits forever',
    rows: read,
  });
  const count = async (table: string): Promise<number> => {
    for await (const row of driver.query<{ n: unknown }>({
      sql: `SELECT COUNT(*) AS n FROM ${table}`,
    })) {
      return Number(row.n);
    }
    return 0;
  };
  const [stored, marked] =
    next === 'ended'
      ? await inTime(Promise.all([count('target'), count('marker')]), [-1, -1])
      : [-1, -1];

  // A case that hung may still hold the connection, and closing the driver would wait for it.
  if ([end, rest.end, next].includes('waits forever')) {
    await inTime(
      connection.destroy().catch(() => undefined),
      undefined,
    );
  }
  return faults({ statement, ender, reader }, { end, rest, next, stored, marked });
}

function transactionOf(on: Queryable): Transaction {
  if (!('commit' in on)) throw new Error('No transaction');
  return on as Transaction;
}

function faults(
  { statement, ender, reader }: ResultEndCase,
  seen: { end: string; rest: Outcome; next: string; stored: number; marked: number },
): string[] {
  const { rows, writes, failsLateWith } = statement;
  const { end, rest, next, stored, marked } = seen;
  const found: string[] = [];
  const expect = (holds: boolean, fault: string) => {
    if (!holds) found.push(`${fault}: ${JSON.stringify(seen)}`);
  };
  const stops = ender === 'the reader, by stopping';
  const readsOn = ender === 'the reader, by reading on';
  const underWay =
    reader === 'the first read just called' || reader === 'a loop that goes on reading';
  // The driver may refuse a statement that has not been sent when its connection is released.
  const neverSent =
    reader === 'the first read just called' &&
    ender.endsWith('of the connection') &&
    rest.end === 'DRIVER.NOT_CONNECTED' &&
    rest.rows === 0 &&
    stored === 0;
  const readerWasTold = failsLateWith !== undefined && rest.end === failsLateWith;

  expect(end !== 'waits forever', 'whoever ends the result waits forever');
  expect(rest.end !== 'waits forever', 'the reader waits forever');
  expect(next === 'ended' && marked === 1, 'the next statement fails');
  if (!stops && !(readsOn && failsLateWith !== undefined)) {
    expect(
      rest.end !== 'ended' || (rest.rows === rows && failsLateWith === undefined),
      'the reader is told that it has all rows',
    );
  }
  if (failsLateWith === undefined) {
    expect(end === 'ended', 'whoever ends the result gets an error');
    if (statement.arrivesAtOnce && !stops && !underWay && ender !== 'destroy of the connection') {
      expect(rest.end === 'ended' && rest.rows === rows, 'a result that had arrived is refused');
    }
    if (readsOn) expect(rest.rows === rows, 'reading on misses rows');
  } else if (writes || readsOn) {
    const mustTell = readsOn || stops || ender === 'commit' || ender.startsWith('release');
    expect(
      !mustTell || end === failsLateWith || readerWasTold || neverSent,
      'nobody is told that the statement failed',
    );
  } else {
    const aborted = statement.failureAbortsTransaction === true && readerWasTold;
    // A driver that reads in batches may know of the failure when the reader stops at an earlier row.
    const stoppedAfterFailure = stops && end === failsLateWith;
    expect(
      end === 'ended' || aborted || stoppedAfterFailure,
      'a read that failed late fails its end',
    );
  }
  if (writes && next === 'ended' && !neverSent) {
    const undone = failsLateWith !== undefined || ender.startsWith('rollback');
    if (ender !== 'destroy of the connection') {
      expect(stored === (undone ? 0 : rows), 'the wrong rows are stored');
    } else expect(stored === 0 || stored === rows, 'a part of the write is stored');
  }
  return found;
}

/** Every combination that makes sense: a reader has read all rows of a large result only by reading on. */
export function resultEndCases(
  statements: Record<string, StreamedStatement>,
): [string, ResultEndCase][] {
  return Object.entries(statements).flatMap(([name, statement]) =>
    resultEnders.flatMap((ender) =>
      readerPositions
        .filter((reader) => statement.arrivesAtOnce || reader !== 'all rows read')
        .filter((reader) => !ender.includes('reader') || reader.endsWith('read'))
        .map((reader): [string, ResultEndCase] => [
          `${name}, ended by ${ender}, with ${reader}`,
          { statement, ender, reader },
        ]),
    ),
  );
}
