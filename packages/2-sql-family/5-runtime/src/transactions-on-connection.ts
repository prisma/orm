import type { PlaceOnDatabase, RunningTransaction } from './statement-parent';

interface Entry {
  place: () => PlaceOnDatabase;
}

/** The transactions that may be open on the database, for one held connection. Usually that is one or none. It is more while a `BEGIN` is under way that follows a transaction whose end failed or has no answer yet. */
export class TransactionsOnConnection {
  readonly #entries: Entry[] = [];

  /** Call this directly before the driver gets the `BEGIN`. */
  begin(start: RunningTransaction): Entry {
    const place = { running: start, around: undefined, ending: undefined };
    const entry: Entry = { place: () => place };
    this.#entries.push(entry);
    return entry;
  }

  /** The database has accepted the `BEGIN`. An earlier transaction has ended then. Or it goes on as this one, because PostgreSQL only warns about a `BEGIN` within a transaction, and then it also ends with this one. */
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
    const place = last.place();
    return this.#entries.length === 1 ? place : { ...place, around: 'unknown' };
  }
}

/** The place of a statement on a connection without a transaction. */
export const nowhere: PlaceOnDatabase = {
  running: undefined,
  around: undefined,
  ending: undefined,
};
