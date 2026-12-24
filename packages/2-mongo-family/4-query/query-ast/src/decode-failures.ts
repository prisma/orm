import {
  isRuntimeError,
  type RuntimeErrorEnvelope,
  runtimeError,
} from '@internal/framework-components/runtime';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError, type StructuredError } from '@internal/utils/structured-error';
import type { NonExhaustive } from '@internal/utils/types';

/** What about a stored document does not fit the shape it is read with: the `reason` of a `RUNTIME.DECODE_FAILED` on MongoDB. */
export type MongoDecodeFailureReason = NonExhaustive<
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

const AFTER_WRITE = 'The write was applied before its result was read, so do not repeat it.';

/** The names `structuredError` and `runtimeError` give the errors they make. An application's own error class can have a code of the same form. */
const PRISMA_ERROR_NAMES: ReadonlySet<string> = new Set(['StructuredError', 'RuntimeError']);

function isPrismaError(error: unknown): error is StructuredError {
  return isStructuredError(error) && PRISMA_ERROR_NAMES.has(error.name);
}

/**
 * The failure to read a document that a write returned or changed, saying in `details.write` that the write is stored, so that code that retries can tell. It keeps the error's code and has the error as its cause. An error that is not one of Prisma's, such as one of the MongoDB driver or of the application, is returned as it is.
 */
export function failureAfterWrite(error: unknown): unknown {
  if (!isPrismaError(error)) return error;
  const { code, message, why, fix, nextActions, where, meta, docsUrl } = error;
  const details = isRuntimeError(error) ? error.details : meta;
  const sentence = /[.!?]$/.test(message) ? message : `${message}.`;
  const failure: RuntimeErrorEnvelope = Object.assign(
    runtimeError(code, `${sentence} ${AFTER_WRITE}`, { ...details, ...APPLIED }),
    {
      ...ifDefined('why', why),
      ...ifDefined('fix', fix),
      ...ifDefined('nextActions', nextActions),
      ...ifDefined('where', where),
      ...ifDefined('meta', meta),
      ...ifDefined('docsUrl', docsUrl),
    },
  );
  failure.cause = error;
  return failure;
}
