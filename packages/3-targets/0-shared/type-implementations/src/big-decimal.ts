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

export type DecimalTextBound =
  | { readonly kind: 'digits'; readonly integerDigits: number; readonly fractionDigits: number }
  | { readonly kind: 'text-length'; readonly longestText: number };

export type BigDecimalToTextResult = NonExhaustive<
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'beyond-bound';
      readonly integerDigits: number;
      readonly fractionDigits: number;
      readonly significantDigits: number;
      readonly exponent: number;
      readonly textLength: number;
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
  const counted = countedMagnitude(value);
  const integerDigits = Math.max(0, counted.count + counted.exponent);
  const fractionDigits = Math.max(0, -counted.exponent);
  const textLength = plainTextLength(counted);
  const beyond =
    bound.kind === 'digits'
      ? integerDigits > bound.integerDigits || fractionDigits > bound.fractionDigits
      : textLength > bound.longestText;
  if (beyond) {
    return {
      kind: 'beyond-bound',
      integerDigits,
      fractionDigits,
      significantDigits: counted.count,
      exponent: counted.exponent,
      textLength,
      shown: shownCounted(value, counted),
    };
  }
  return { kind: 'text', text: value.toString() };
}

interface CountedMagnitude {
  readonly negative: boolean;
  readonly magnitude: bigint;
  readonly count: number;
  readonly countPower: bigint;
  readonly exponent: number;
}

const DECIMAL_DIGITS_PER_HEX_DIGIT = Math.log10(16);

function countedMagnitude(value: BigDecimal): CountedMagnitude {
  const mantissa = value._mantissa;
  const negative = mantissa < 0n;
  const magnitude = negative ? -mantissa : mantissa;
  return {
    negative,
    magnitude,
    ...decimalDigitCount(magnitude),
    exponent: mantissa === 0n ? 0 : value._exponent,
  };
}

function decimalDigitCount(magnitude: bigint): { count: number; countPower: bigint } {
  if (magnitude < 10n) return { count: 1, countPower: 10n };
  const hexDigits = magnitude.toString(16).length;
  let count = Math.max(1, Math.floor((hexDigits - 1) * DECIMAL_DIGITS_PER_HEX_DIGIT) - 1);
  let countPower = 10n ** BigInt(count);
  while (magnitude >= countPower) {
    count += 1;
    countPower *= 10n;
  }
  return { count, countPower };
}

function leadingDigits({ magnitude, count, countPower }: CountedMagnitude): string {
  if (count <= SHOWN_SIGNIFICANT_DIGITS) return magnitude.toString();
  return (magnitude / (countPower / SHOWN_SIGNIFICANT_POWER)).toString();
}

function plainTextLength({ negative, count, exponent }: CountedMagnitude): number {
  const sign = negative ? 1 : 0;
  if (exponent >= 0) return sign + count + exponent;
  const integerDigits = Math.max(1, count + exponent);
  return sign + integerDigits + 1 + Math.max(count, -exponent) - Math.max(0, count + exponent);
}

function shownCounted(value: BigDecimal, counted: CountedMagnitude): string {
  if (plainTextLength(counted) <= SHOWN_TEXT_LIMIT) return value.toString();
  return shownSignificand({
    negative: counted.negative,
    leading: leadingDigits(counted),
    count: counted.count,
    exponent: counted.exponent,
  });
}

export function shownBigDecimal(value: BigDecimal): string {
  if (!value.isFinite()) return value.toString();
  return shownCounted(value, countedMagnitude(value));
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
const SHOWN_SIGNIFICANT_POWER = 10n ** BigInt(SHOWN_SIGNIFICANT_DIGITS);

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
  const { negative, digits, exponent } = decimalTextSignificand(text);
  return shownSignificand({
    negative,
    leading: digits.slice(0, SHOWN_SIGNIFICANT_DIGITS),
    count: digits.length,
    exponent,
  });
}

function shownSignificand({
  negative,
  leading,
  count,
  exponent,
}: {
  readonly negative: boolean;
  readonly leading: string;
  readonly count: number;
  readonly exponent: number;
}): string {
  const largest = exponent + count - 1;
  const afterPoint = leading.length > 1 ? `.${leading.slice(1)}` : '';
  const cut = count > SHOWN_SIGNIFICANT_DIGITS ? '…' : '';
  return `${negative ? '-' : ''}${leading[0]}${afterPoint}${cut}E${largest < 0 ? '-' : '+'}${Math.abs(largest)}`;
}
