import { isRuntimeError, runtimeError } from '@internal/framework-components/runtime';

/** The failure to decode a document read after a write, saying that the write was applied, so that code that retries can tell. Any other error is returned as it is. */
export function decodeFailureAfterWrite(error: unknown): unknown {
  if (!isRuntimeError(error) || error.code !== 'RUNTIME.DECODE_FAILED') return error;
  const failure = runtimeError(
    error.code,
    `${error.message} The write was applied before its result was read, so do not repeat it.`,
    { ...error.details, writeApplied: true },
  );
  failure.cause = error.cause;
  return failure;
}
