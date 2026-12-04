import { BigDecimal } from '@formatjs/bigdecimal';
import type { NonExhaustive } from '@internal/utils/types';
import { decimalTextWithoutExponent } from './decimal';
import { describeValue } from './temporal-text';

export function isBigDecimal(value: unknown): value is BigDecimal {
  return value instanceof BigDecimal;
}

export function bigDecimalFromText(text: string): BigDecimal | undefined {
  const plain = decimalTextWithoutExponent(text);
  return plain === undefined ? undefined : new BigDecimal(plain);
}

export interface DecimalTextBound {
  readonly integerDigits: number;
  readonly fractionDigits: number;
}

export type BigDecimalToTextResult = NonExhaustive<
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'beyond-bound';
      readonly integerDigits: number;
      readonly fractionDigits: number;
      readonly significantDigits: number;
      readonly exponent: number;
      readonly shown: string;
    }
  | { readonly kind: 'another-copy' }
  | { readonly kind: 'wrong-type'; readonly received: string },
  'kind'
>;

export function bigDecimalToText(value: unknown, bound: DecimalTextBound): BigDecimalToTextResult {
  if (isBigDecimal(value)) return finiteTextWithin(value, bound);
  if (isBigDecimalOfAnotherCopy(value)) return { kind: 'another-copy' };
  return { kind: 'wrong-type', received: describeValue(value) };
}

function finiteTextWithin(value: BigDecimal, bound: DecimalTextBound): BigDecimalToTextResult {
  if (!value.isFinite()) return { kind: 'text', text: value.toString() };
  const { digits, exponent } = bigDecimalSignificand(value);
  const integerDigits = Math.max(0, digits.length + exponent);
  const fractionDigits = Math.max(0, -exponent);
  if (integerDigits > bound.integerDigits || fractionDigits > bound.fractionDigits) {
    return {
      kind: 'beyond-bound',
      integerDigits,
      fractionDigits,
      significantDigits: digits.length,
      exponent,
      shown: shownBigDecimal(value),
    };
  }
  return { kind: 'text', text: value.toString() };
}

function bigDecimalSignificand(value: BigDecimal): DecimalSignificand {
  const mantissa = value._mantissa;
  if (mantissa === 0n) return { negative: false, digits: '0', exponent: 0 };
  const negative = mantissa < 0n;
  return {
    negative,
    digits: (negative ? -mantissa : mantissa).toString(),
    exponent: value._exponent,
  };
}

function plainTextLength({ negative, digits, exponent }: DecimalSignificand): number {
  const sign = negative ? 1 : 0;
  if (exponent >= 0) return sign + digits.length + exponent;
  const integerDigits = Math.max(1, digits.length + exponent);
  return (
    sign +
    integerDigits +
    1 +
    Math.max(digits.length, -exponent) -
    Math.max(0, digits.length + exponent)
  );
}

export function shownBigDecimal(value: BigDecimal): string {
  if (!value.isFinite()) return value.toString();
  const significand = bigDecimalSignificand(value);
  if (plainTextLength(significand) <= SHOWN_TEXT_LIMIT) return value.toString();
  return shownSignificand(significand);
}

function isBigDecimalOfAnotherCopy(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const madeBy: unknown = Reflect.get(value, 'constructor');
  return (
    typeof madeBy === 'function' &&
    madeBy.name === BigDecimal.name &&
    typeof Reflect.get(value, '_mantissa') === 'bigint'
  );
}

export interface DecimalSignificand {
  readonly negative: boolean;
  readonly digits: string;
  readonly exponent: number;
}

const SHOWN_TEXT_LIMIT = 40;
const SHOWN_SIGNIFICANT_DIGITS = 35;

export function decimalTextSignificand(text: string): DecimalSignificand {
  const negative = text.startsWith('-');
  const [integer = '', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const written = `${integer}${fraction}`.replace(/^0+/, '');
  const digits = written.replace(/0+$/, '');
  if (digits === '') return { negative: false, digits: '0', exponent: 0 };
  return { negative, digits, exponent: written.length - digits.length - fraction.length };
}

export function shownDecimalText(text: string): string {
  if (text.length <= SHOWN_TEXT_LIMIT) return text;
  return shownSignificand(decimalTextSignificand(text));
}

function shownSignificand({ negative, digits, exponent }: DecimalSignificand): string {
  const largest = exponent + digits.length - 1;
  const shown = digits.slice(0, SHOWN_SIGNIFICANT_DIGITS);
  const afterPoint = shown.length > 1 ? `.${shown.slice(1)}` : '';
  const cut = digits.length > SHOWN_SIGNIFICANT_DIGITS ? '…' : '';
  return `${negative ? '-' : ''}${shown[0]}${afterPoint}${cut}E${largest < 0 ? '-' : '+'}${Math.abs(largest)}`;
}
