import { numericKeyOfText } from './bson-numeric';
import { usualDecimal128Text } from './decimal128-form';
import { isInt64, longForm } from './extended-json-form';

/**
 * For a number in JSON text that a JavaScript number would round, such as `9007199254740993`, the stored form that keeps it: a `$numberLong` when it fits, otherwise a `$numberDecimal`, or `undefined` in `form` when no BSON number holds it. It gives `undefined` for a number that is kept.
 */
export function exactNumberForm(text: string): { readonly form: object | undefined } | undefined {
  if (numericKeyOfText(text) === numericKeyOfText(String(Number(text)))) return undefined;
  if (/^-?\d+$/.test(text) && isInt64(BigInt(text))) return { form: longForm(BigInt(text)) };
  const decimal = usualDecimal128Text(text);
  return { form: decimal === undefined ? undefined : { $numberDecimal: decimal } };
}
