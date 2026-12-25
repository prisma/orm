import type { StorageRow } from './edge';
import { stitchedKey } from './stitch-key';

export interface NumberedKey {
  readonly number: number;
  readonly key: StorageRow;
}

export interface NumberedKeys {
  readonly keys: readonly NumberedKey[];
  /** The number of each row's key, by the row's position; `undefined` for a row with a null in its key, which no row is related to. */
  readonly numbers: readonly (number | undefined)[];
}

/** Numbers the keys rows hold in `columns`. Rows share a number only when their keys are certainly the same value; a key that can't be compared here, such as a decimal, gets a number of its own. */
export function numberKeys(rows: readonly StorageRow[], columns: readonly string[]): NumberedKeys {
  const keys: NumberedKey[] = [];
  const numberByText = new Map<string, number>();
  const numbers = rows.map((row) => {
    const parts = columns.map((column) => row[column]);
    if (parts.some((part) => part === null || part === undefined)) {
      return undefined;
    }
    const text = stitchedKey(parts);
    const known = text === undefined ? undefined : numberByText.get(text);
    if (known !== undefined) {
      return known;
    }
    const number = keys.length;
    keys.push({
      number,
      key: Object.fromEntries(columns.map((column, index) => [column, parts[index]])),
    });
    if (text !== undefined) {
      numberByText.set(text, number);
    }
    return number;
  });
  return { keys, numbers };
}
