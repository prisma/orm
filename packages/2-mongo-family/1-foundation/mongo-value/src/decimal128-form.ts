const MAX_DIGITS = 34;
const EXPONENT = { min: -6176, max: 6111 };
const MAX_COEFFICIENT = 10n ** BigInt(MAX_DIGITS) - 1n;

/** How `Decimal128.toString()` writes `coefficient × 10^exponent`. */
function decimalText(coefficient: string, exponent: number): string {
  const scientific = coefficient.length - 1 + exponent;
  if (scientific >= MAX_DIGITS || scientific <= -7 || exponent > 0) {
    const fraction = coefficient.length > 1 ? `.${coefficient.slice(1)}` : '';
    return `${coefficient.slice(0, 1)}${fraction}E${scientific > 0 ? '+' : ''}${scientific}`;
  }
  if (exponent === 0) return coefficient;
  const digits = coefficient.padStart(1 - exponent, '0');
  return `${digits.slice(0, exponent)}.${digits.slice(exponent)}`;
}

/** Whether `text` is how `Decimal128.toString()` writes the value that `Decimal128.fromString` reads from it. */
export function isDecimal128Text(text: string): boolean {
  if (text === 'NaN' || text === 'Infinity' || text === '-Infinity') return true;
  const parts = /^-?(\d+)(?:\.(\d+))?(?:E([+-]\d+|0))?$/.exec(text);
  if (parts === null) return false;
  const [, whole = '', fraction = '', power = '0'] = parts;
  const coefficient = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const exponent = Number(power) - fraction.length;
  return (
    coefficient.length <= MAX_DIGITS &&
    exponent >= EXPONENT.min &&
    exponent <= EXPONENT.max &&
    decimalText(coefficient, exponent) === text.replace('-', (sign, at) => (at === 0 ? '' : sign))
  );
}

/** How `Decimal128.toString()` writes the number that `text` spells in some other way, or `undefined` when a Decimal128 does not hold it exactly. */
export function usualDecimal128Text(text: string): string | undefined {
  const parts = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text);
  if (parts === null) return undefined;
  const [, sign, whole = '', fraction = '', power = '0'] = parts;
  if (`${whole}${fraction}` === '') return undefined;
  const coefficient = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const written = `${sign === '-' ? '-' : ''}${decimalText(coefficient, Number(power) - fraction.length)}`;
  return isDecimal128Text(written) ? written : undefined;
}

/** Whether `bytes`, in BSON's order, are the ones `Decimal128.fromString` gives. A decimal can be encoded in other ways, which have the same text and other bytes. */
export function hasUsualDecimal128Bytes(bytes: Uint8Array): boolean {
  if (bytes.length !== 16) return false;
  const top = bytes[15] ?? 0;
  const isSpecialOrTooLarge = (top & 0x60) === 0x60;
  if (isSpecialOrTooLarge) {
    return [0x7c, 0x78, 0xf8].includes(top) && bytes.subarray(0, 15).every((byte) => byte === 0);
  }
  let coefficient = BigInt((bytes[14] ?? 0) & 1);
  for (let index = 13; index >= 0; index--) {
    coefficient = (coefficient << 8n) | BigInt(bytes[index] ?? 0);
  }
  return coefficient <= MAX_COEFFICIENT;
}
