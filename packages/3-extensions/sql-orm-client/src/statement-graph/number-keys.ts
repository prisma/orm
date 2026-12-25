import type { KeyColumn, KeyValue, NumberedKey } from '../key-list';
import type { StorageRow } from './edge';

export interface NumberedKeys {
  readonly keys: readonly NumberedKey[];
  /** The number of each row's key, by the row's position; `undefined` for a row with a null in its key, which no row is related to. */
  readonly numbers: readonly (number | undefined)[];
}

/** Numbers the keys rows hold in `columns`. Rows share a number when the driver returned the same values for them. */
export function numberKeys(
  rows: readonly StorageRow[],
  columns: readonly KeyColumn[],
): NumberedKeys {
  const keys: NumberedKey[] = [];
  const numberByText = new Map<string, number>();
  const numbers = rows.map((row) => {
    const returned = columns.map(({ raw }) => row[raw.alias]);
    if (returned.some((value) => value === null || value === undefined)) {
      return undefined;
    }
    const text = JSON.stringify(returned.map(typedText));
    const known = numberByText.get(text);
    if (known !== undefined) {
      return known;
    }
    const number = keys.length;
    keys.push({
      number,
      values: columns.map(({ decoded }, index) => keyValue(returned[index], row[decoded.alias])),
    });
    numberByText.set(text, number);
    return number;
  });
  return { keys, numbers };
}

/** The value to send: the one the driver returned, which is exactly the stored one. An integer goes through its codec instead, when that has kept every digit, because MySQL compares an integer with text as doubles. */
function keyValue(returned: unknown, decoded: unknown): KeyValue {
  const isInteger = typeof decoded === 'bigint' || Number.isSafeInteger(decoded);
  return isInteger && String(decoded) === String(returned)
    ? { value: decoded, encoded: false }
    : { value: returned, encoded: true };
}

function typedText(value: unknown): readonly [type: string, text: string] {
  return value instanceof Uint8Array ? ['bytes', value.join()] : [typeof value, String(value)];
}
