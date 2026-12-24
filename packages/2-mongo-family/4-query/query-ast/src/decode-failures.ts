import { isRuntimeError, runtimeError } from '@internal/framework-components/runtime';
import type { NonExhaustive } from '@internal/utils/types';

/** What about a stored document does not fit the shape it is read with: the `problem` of a `RUNTIME.DECODE_FAILED` on MongoDB. */
export type MongoDecodeProblem = NonExhaustive<
  | 'missing-value'
  | 'null-value'
  | 'not-a-list'
  | 'not-a-document'
  | 'value-refused'
  | 'not-an-enum-member'
>;

/** What became of the write whose result could not be read: the `write` of a `RUNTIME.DECODE_FAILED` on MongoDB. */
export type MongoWriteOutcome = NonExhaustive<'applied'>;

const APPLIED: { readonly write: MongoWriteOutcome } = { write: 'applied' };

/** `error` with `sentence` added when it is a failure to decode a document; any other error as it is. */
function explained(
  error: unknown,
  sentence: string,
  details: Readonly<Record<string, unknown>> = {},
): unknown {
  if (!isRuntimeError(error) || error.code !== 'RUNTIME.DECODE_FAILED') return error;
  const failure = runtimeError(error.code, `${error.message} ${sentence}`, {
    ...error.details,
    ...details,
  });
  failure.cause = error.cause;
  return failure;
}

/** The failure to read a document that a write returned or changed. It says that the write is stored, so that code that retries can tell. */
export function decodeFailureAfterWrite(error: unknown): unknown {
  return explained(
    error,
    'The write was applied before its result was read, so do not repeat it.',
    APPLIED,
  );
}

/** The failure to read a document that `deleteAll` was about to delete. */
export function decodeFailureBeforeDelete(error: unknown): unknown {
  return explained(
    error,
    'Nothing was deleted: deleteAll reads the documents first, to return them. deleteAndCount deletes without reading them.',
  );
}
