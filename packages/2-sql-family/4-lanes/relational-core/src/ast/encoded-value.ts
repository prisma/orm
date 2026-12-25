const mark = Symbol.for('prisma.sql.encodedValue');

/**
 * The value of a parameter in the driver's form, as a column read without a codec gives it. It is sent as it is, and the parameter's codec only decides how the SQL casts it. The mark is on the value, not on the parameter, so that a rewriter's copy of the parameter keeps it.
 */
export interface EncodedValue {
  readonly [mark]: true;
  readonly wire: unknown;
}

export function encodedValue(wire: unknown): EncodedValue {
  return Object.freeze({ [mark]: true as const, wire });
}

/** It reads a symbol of the global registry, so it also recognises a value that another copy of this module made. */
export function isEncodedValue(value: unknown): value is EncodedValue {
  return typeof value === 'object' && value !== null && Reflect.get(value, mark) === true;
}
