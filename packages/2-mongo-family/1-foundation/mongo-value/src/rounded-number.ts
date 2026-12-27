import { numericKey, numericKeyOfText, wholeNumberOfText } from './bson-numeric';
import { usualDecimal128Text } from './decimal128-form';
import { isInt64, longForm } from './extended-json-form';

export interface RoundedNumber {
  /** The number a JavaScript number makes of the text. */
  readonly rounded: string;
  /** The stored form that keeps the number: a `$numberLong` when it fits, otherwise a `$numberDecimal`, or `undefined` when no BSON number holds it. */
  readonly form: object | undefined;
}

/**
 * What becomes of a number in JSON text that a JavaScript number would round, or `undefined` for one it keeps. A whole number that fits in 64 bits is kept only when its value is: JavaScript prints 2^56, 72057594037927936, as `72057594037927940`, so its own text says nothing. Any other number is kept as well when JavaScript prints the same number, as it does for `0.1`, which no binary number holds exactly.
 */
export function roundedNumberOf(text: string): RoundedNumber | undefined {
  const number = Number(text);
  const key = numericKeyOfText(text);
  if (key === numericKey(number)) return undefined;
  const whole = wholeNumberOfText(text);
  const rounded = String(whole === undefined ? number : BigInt(number));
  if (whole !== undefined && isInt64(whole)) return { rounded, form: longForm(whole) };
  if (key === numericKeyOfText(String(number))) return undefined;
  const decimal = usualDecimal128Text(text);
  return {
    rounded,
    form: decimal === undefined ? undefined : { $numberDecimal: decimal },
  };
}
