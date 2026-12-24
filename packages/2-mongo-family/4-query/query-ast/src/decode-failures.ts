import {
  isRuntimeError,
  type RuntimeErrorEnvelope,
  runtimeError,
} from '@internal/framework-components/runtime';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError, structuredError } from '@internal/utils/structured-error';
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

/** What became of the write whose result could not be read: the `write` in the details of an error on MongoDB. */
export type MongoWriteOutcome = NonExhaustive<'applied'>;

const APPLIED: { readonly write: MongoWriteOutcome } = { write: 'applied' };

function withSentence(message: string, sentence: string): string {
  return `${message}${/[.!?]$/.test(message) ? '' : '.'} ${sentence}`;
}

const AFTER_WRITE = 'The write was applied before its result was read, so do not repeat it.';

/**
 * The failure to read a document that a write returned or changed, saying that the write is stored, so that code that retries can tell. It keeps the error's code. An error that is not one of Prisma's, such as one the MongoDB driver throws, is returned as it is.
 */
export function failureAfterWrite(error: unknown): unknown {
  if (isRuntimeError(error)) {
    return runtimeFailure(error, AFTER_WRITE, { ...error.details, ...APPLIED });
  }
  if (!isStructuredError(error)) return error;
  const { code, message, why, fix, nextActions, where, severity, meta, docsUrl, cause } = error;
  return structuredError(code, withSentence(message, AFTER_WRITE), {
    ...ifDefined('why', why),
    ...ifDefined('fix', fix),
    ...ifDefined('nextActions', nextActions),
    ...ifDefined('where', where),
    ...ifDefined('severity', severity),
    meta: { ...meta, ...APPLIED },
    ...ifDefined('docsUrl', docsUrl),
    cause,
  });
}

/** The failure to decode a document that `deleteAll` was about to delete. Any other error is returned as it is. */
export function decodeFailureBeforeDelete(error: unknown): unknown {
  return isRuntimeError(error) && error.code === 'RUNTIME.DECODE_FAILED'
    ? runtimeFailure(
        error,
        'Nothing was deleted: deleteAll reads the documents first, to return them. deleteAndCount deletes without reading them.',
        error.details,
      )
    : error;
}

function runtimeFailure(
  error: RuntimeErrorEnvelope,
  sentence: string,
  details: Record<string, unknown> | undefined,
): RuntimeErrorEnvelope {
  const failure = runtimeError(error.code, withSentence(error.message, sentence), details);
  failure.cause = error.cause;
  return failure;
}
