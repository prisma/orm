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
