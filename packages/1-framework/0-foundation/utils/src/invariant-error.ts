/**
 * A bug in Prisma 8, not a user error. Never catch this except at the
 * outermost boundary for crash reporting — an InvariantError means an invariant
 * broke and the process cannot reliably continue. User-facing failures use
 * `structuredError` with a dotted code instead.
 */
export class InvariantError extends Error {
  readonly isPrismaInvariantError = true;

  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'InvariantError';
  }
}

export function isInvariantError(e: unknown): e is InvariantError {
  return (
    typeof e === 'object' &&
    e !== null &&
    'isPrismaInvariantError' in e &&
    e.isPrismaInvariantError === true
  );
}

export function assertNever(value: never, message?: string): never {
  throw new InvariantError(message ?? `Unreachable: unexpected value ${String(value)}`);
}
