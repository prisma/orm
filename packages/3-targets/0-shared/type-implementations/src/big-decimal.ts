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

export type BigDecimalToTextResult = NonExhaustive<
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'another-copy' }
  | { readonly kind: 'wrong-type'; readonly received: string },
  'kind'
>;

export function bigDecimalToText(value: unknown): BigDecimalToTextResult {
  if (isBigDecimal(value)) return { kind: 'text', text: value.toString() };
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
  const largest = exponent + digits.length - 1;
  const shown = digits.slice(0, SHOWN_SIGNIFICANT_DIGITS);
  const afterPoint = shown.length > 1 ? `.${shown.slice(1)}` : '';
  const cut = digits.length > SHOWN_SIGNIFICANT_DIGITS ? '…' : '';
  return `${negative ? '-' : ''}${shown[0]}${afterPoint}${cut}E${largest < 0 ? '-' : '+'}${Math.abs(largest)}`;
}
