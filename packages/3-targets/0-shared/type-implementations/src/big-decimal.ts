import { BigDecimal } from '@formatjs/bigdecimal';
import type { NonExhaustive } from '@internal/utils/types';
import { describeValue } from './temporal-text';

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
