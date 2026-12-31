import type { EndOnDatabase, PlaceOnDatabase, RunningTransaction } from './statement-parent';

interface Entry {
  /** The transaction whose `BEGIN` the driver has got. */
  readonly start: RunningTransaction;
  place: () => Pick<PlaceOnDatabase, 'running' | 'around' | 'ending'>;
}

interface Earlier {
  readonly start: RunningTransaction;
  readonly running: RunningTransaction | undefined;
  readonly ending: EndOnDatabase | undefined;
}

/** The place of a statement on a held connection, as it was when the driver got the statement. */
class PlaceOnConnection implements PlaceOnDatabase {
  readonly running: RunningTransaction | undefined;
  readonly ending: EndOnDatabase | undefined;
  readonly #aroundInTransaction: RunningTransaction | undefined;
  readonly #earlier: readonly Earlier[];

  constructor(place: PlaceOnDatabase, earlier: readonly Earlier[]) {
    this.running = place.running;
    this.ending = place.ending;
    this.#aroundInTransaction = place.around;
    this.#earlier = earlier;
  }

  get around(): RunningTransaction | undefined {
    if (this.#aroundInTransaction !== undefined) return this.#aroundInTransaction;
    const mayRun = this.#earlier.filter(
      ({ start, ending }) => !start.startFailed && ending?.outcome !== 'succeeded',
    );
    const last = mayRun.at(-1);
    return last?.running ?? last?.start;
  }
}

/** The transactions that may be open on the database, for one held connection. Usually that is one or none. It is more while a `BEGIN` is under way that follows a transaction whose end failed or has no answer yet. */
export class TransactionsOnConnection {
  readonly #entries: Entry[] = [];

  /** Call this directly before the driver gets the `BEGIN`. */
  begin(start: RunningTransaction): Entry {
    const place = { running: start, around: undefined, ending: undefined };
    const entry: Entry = { start, place: () => place };
    this.#entries.push(entry);
    return entry;
  }

  /** The database has accepted the `BEGIN`, so every transaction before it has ended. */
  accept(entry: Entry, place: Entry['place']): void {
    this.#entries.splice(0, Math.max(0, this.#entries.indexOf(entry)));
    entry.place = place;
  }

  /** The database has refused the `BEGIN` or has ended the transaction, or the connection was given up. */
  remove(entry: Entry): void {
    const index = this.#entries.indexOf(entry);
    if (index >= 0) this.#entries.splice(index, 1);
  }

  get placeOnDatabase(): PlaceOnDatabase {
    const last = this.#entries.at(-1);
    if (last === undefined) return nowhere;
    const earlier = this.#entries.slice(0, -1).map(({ start, place }) => {
      const { running, ending } = place();
      return { start, running, ending };
    });
    return new PlaceOnConnection(last.place(), earlier);
  }
}

/** The place of a statement on a connection without a transaction. */
export const nowhere: PlaceOnDatabase = {
  running: undefined,
  around: undefined,
  ending: undefined,
};
