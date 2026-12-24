const DUPLICATE_KEY = 11000;

/** True for the server's duplicate-key error. A client that does not promote BSON values reports the code as an `Int32`, so it is compared as a number. */
export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    Number(error.code) === DUPLICATE_KEY
  );
}
