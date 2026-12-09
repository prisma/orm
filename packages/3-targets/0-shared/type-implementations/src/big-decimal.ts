import { BigDecimal } from '@formatjs/bigdecimal';
import type { NonExhaustive } from '@internal/utils/types';
import { decimalTextWithoutExponent } from './decimal';
import { describeValue } from './temporal-text';

export function bigDecimalFromText(text: string): BigDecimal | undefined {
  const plain = decimalTextWithoutExponent(text);
  return plain === undefined ? undefined : new BigDecimal(plain);
}

export type BigDecimalToTextResult = NonExhaustive<
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'another-copy' }
  | { readonly kind: 'wrong-type'; readonly received: string },
  'kind'
>;

export function bigDecimalToText(value: unknown): BigDecimalToTextResult {
  if (value instanceof BigDecimal) return { kind: 'text', text: value.toString() };
  if (isBigDecimalOfAnotherCopy(value)) return { kind: 'another-copy' };
  return { kind: 'wrong-type', received: describeValue(value) };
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
