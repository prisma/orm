import { isRuntimeError, runtimeError } from '@internal/framework-components/runtime';

/** The failure to decode a document that `deleteAll` was about to delete. Any other error is returned as it is. */
export function decodeFailureBeforeDelete(error: unknown): unknown {
  if (!isRuntimeError(error) || error.code !== 'RUNTIME.DECODE_FAILED') return error;
  const failure = runtimeError(
    error.code,
    `${error.message} Nothing was deleted: deleteAll reads the documents first, to return them. deleteAndCount deletes without reading them.`,
    error.details,
  );
  failure.cause = error;
  return failure;
}
