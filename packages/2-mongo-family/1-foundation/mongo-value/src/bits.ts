const INT32 = { min: -(2 ** 31), max: 2 ** 31 - 1 };

export function isInt32(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= INT32.min && value <= INT32.max
  );
}

interface Bits {
  readonly high: number;
  readonly low: number;
}

/** The high and low 32 bits of a `Long` or a `Timestamp`, whichever version of `bson` made it. */
export function bitsOf(value: object): Bits | undefined {
  const high: unknown = Reflect.get(value, 'high');
  const low: unknown = Reflect.get(value, 'low');
  return isInt32(high) && isInt32(low) ? { high, low } : undefined;
}

/** The number these bits are in BSON, whose 64-bit integers are signed. */
export function signed64Of({ high, low }: Bits): bigint {
  return (BigInt(high) << 32n) | BigInt(low >>> 0);
}
