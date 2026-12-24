import { notOk, ok, type Result } from '@internal/utils/result';

/** Why a value cannot be written or read, and where it is. */
export interface ExtendedJsonRefusal {
  /** The path of the value from the value given, such as `$set.at`; empty for the value itself. */
  readonly path: string;
  /** What is there, such as `undefined` or `a DBRef`. */
  readonly found: string;
  /** What to write instead. */
  readonly fix: string;
  /** Whether a document has a key of Extended JSON, which stored documents have too. */
  readonly extendedJsonKey: boolean;
}

class Refused extends Error {
  constructor(readonly refusal: ExtendedJsonRefusal) {
    super(refusal.found);
  }
}

export function refuse(path: string, found: string, fix: string, extendedJsonKey = false): never {
  throw new Refused({ path, found, fix, extendedJsonKey });
}

export function resultOf<T>(run: () => T): Result<T, ExtendedJsonRefusal> {
  try {
    return ok(run());
  } catch (error) {
    if (error instanceof Refused) return notOk(error.refusal);
    throw error;
  }
}
