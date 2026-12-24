import { notOk, ok, type Result } from '@internal/utils/result';
import type { NonExhaustive } from '@internal/utils/types';

/** The refusals a caller can say more about: a missing value, a document with a key of Extended JSON, which stored documents have too, and a field of a `$jsonSchema` with such a name. */
export type ExtendedJsonRefusalKind = NonExhaustive<
  'undefined' | 'extendedJsonKey' | 'fieldName' | 'other'
>;

/** Why a value cannot be written or read, and where it is. */
export interface ExtendedJsonRefusal {
  /** The path of the value from the value given, such as `$set.at`; empty for the value itself. */
  readonly path: string;
  /** What is there, such as `undefined` or `a DBRef`. */
  readonly found: string;
  /** What to write instead. */
  readonly fix: string;
  readonly kind: ExtendedJsonRefusalKind;
}

class Refused extends Error {
  constructor(readonly refusal: ExtendedJsonRefusal) {
    super(refusal.found);
  }
}

export function refuse(
  path: string,
  found: string,
  fix: string,
  kind: ExtendedJsonRefusalKind = 'other',
): never {
  throw new Refused({ path, found, fix, kind });
}

export function resultOf<T>(run: () => T): Result<T, ExtendedJsonRefusal> {
  try {
    return ok(run());
  } catch (error) {
    if (error instanceof Refused) return notOk(error.refusal);
    throw error;
  }
}
