import { bitsOf, signed64Of } from './bits';
import { bsonClassTag } from './bson-walk';

/** A finite number as `digits × 10^exponent`, with no trailing zero in `digits`. */
interface Decimal {
  readonly digits: bigint;
  readonly exponent: number;
}

type Numeric = Decimal | 'NaN' | 'Infinity' | '-Infinity';

const NUMERIC_TAGS: ReadonlySet<string> = new Set(['Int32', 'Double', 'Long', 'Decimal128']);

function decimalOf(digits: bigint, exponent: number): Decimal {
  if (digits === 0n) return { digits, exponent: 0 };
  const text = digits.toString();
  const significant = text.replace(/0+$/, '');
  return { digits: BigInt(significant), exponent: exponent + text.length - significant.length };
}

function numericOfDouble(value: number): Numeric {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity';
  let scaled = value;
  let halvings = 0;
  while (!Number.isInteger(scaled)) {
    scaled *= 2;
    halvings += 1;
  }
  return decimalOf(BigInt(scaled) * 5n ** BigInt(halvings), -halvings);
}

function numericOfDecimalText(text: string): Numeric | undefined {
  const parts = /^([+-]?)(\d+)(?:\.(\d+))?(?:E([+-]?\d+))?$/i.exec(text);
  if (parts === null) {
    if (/^[+-]?nan$/i.test(text)) return 'NaN';
    if (/^\+?inf(inity)?$/i.test(text)) return 'Infinity';
    return /^-inf(inity)?$/i.test(text) ? '-Infinity' : undefined;
  }
  const [, sign, whole = '', fraction = '', power = '0'] = parts;
  const digits = BigInt(`${whole}${fraction}`);
  return decimalOf(sign === '-' ? -digits : digits, Number(power) - fraction.length);
}

/** The exact value of a JavaScript number, a `bigint` or a BSON number, whichever class holds it. */
function numericOf(value: unknown): Numeric | undefined {
  if (typeof value === 'number') return numericOfDouble(value);
  if (typeof value === 'bigint') return decimalOf(value, 0);
  if (typeof value !== 'object' || value === null) return undefined;
  const tag = bsonClassTag(value);
  if (tag === undefined || !NUMERIC_TAGS.has(tag)) return undefined;
  if (tag === 'Int32' || tag === 'Double') return numericOfDouble(Number(value));
  // The text of an unsigned `Long` is not the signed number BSON stores.
  const bits = tag === 'Long' ? bitsOf(value) : undefined;
  if (bits !== undefined) return decimalOf(signed64Of(bits), 0);
  return numericOfDecimalText(String(value));
}

/**
 * Text that two numbers share exactly when their values are equal. A value a JavaScript number holds has the text `JSON.stringify` gives that number.
 */
export function numericKey(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  return keyOfNumeric(numericOf(value));
}

/** The whole number that decimal text spells, also as `72e3` or `5.0`, or `undefined` for any other and for one of more than 20 digits, which 64 bits do not hold. */
export function wholeNumberOfText(text: string): bigint | undefined {
  const numeric = numericOfDecimalText(text);
  if (numeric === undefined || typeof numeric === 'string') return undefined;
  const { digits, exponent } = numeric;
  const length = digits.toString().replace('-', '').length + exponent;
  return exponent >= 0 && length <= 20 ? digits * 10n ** BigInt(exponent) : undefined;
}

/** The `numericKey` of the number that decimal text spells. */
export function numericKeyOfText(text: string): string | undefined {
  return keyOfNumeric(numericOfDecimalText(text));
}

function keyOfNumeric(numeric: Numeric | undefined): string | undefined {
  if (numeric === undefined || typeof numeric === 'string') return numeric;
  const { digits, exponent } = numeric;
  const nearest = Number(`${digits}e${exponent}`);
  const held = numericOfDouble(nearest);
  return typeof held !== 'string' && held.digits === digits && held.exponent === exponent
    ? JSON.stringify(nearest)
    : `Number(${digits}e${exponent})`;
}

function signOf(difference: number | bigint): -1 | 0 | 1 {
  if (difference < 0) return -1;
  return difference > 0 ? 1 : 0;
}

/** Compares two numbers by value: -1, 0 or 1, or `undefined` when either is not a number or is `NaN`. */
export function compareNumeric(left: unknown, right: unknown): -1 | 0 | 1 | undefined {
  const a = numericOf(left);
  const b = numericOf(right);
  if (a === undefined || b === undefined || a === 'NaN' || b === 'NaN') return undefined;
  if (typeof a === 'string' || typeof b === 'string') {
    const rank = (numeric: Numeric) =>
      numeric === 'Infinity' ? 1 : numeric === '-Infinity' ? -1 : 0;
    return signOf(rank(a) - rank(b));
  }
  const exponent = Math.min(a.exponent, b.exponent);
  const scaled = (value: Decimal) => value.digits * 10n ** BigInt(value.exponent - exponent);
  const difference = scaled(a) - scaled(b);
  return signOf(difference);
}
