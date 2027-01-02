import { ifDefined } from '@internal/utils/defined';
import {
  docsUrlFor,
  isStructuredError,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';

const UNSUPPORTED = 'DRIVER.TRANSACTION_UNSUPPORTED';
const ROLLED_BACK = 'DRIVER.TRANSACTION_ROLLED_BACK';
const SUSPENDED = 'RUNTIME.TRANSACTION_SUSPENDED';
const DUPLICATE_KEY_CODE = 11000;
const NO_SUCH_TRANSACTION_CODE = 251;
const STANDALONE_REFUSAL_CODE = 20;
const STANDALONE_REFUSAL_MESSAGE = 'Transaction numbers are only allowed on a replica set';

// The application's MongoClient can come from another copy of `mongodb`, whose error classes are not ours, so these functions never use instanceof.

/** The `mongodb` package refused an argument. It does so before it sends the first command of a request. */
export function isRefusedArgument(error: unknown): boolean {
  return error instanceof Error && error.name === 'MongoInvalidArgumentError';
}

/** Whether the server refused the transaction because it is standalone. For a write, `mongodb` wraps that error in one about retryable writes, and keeps it in `originalError`. */
export function isStandaloneRefusal(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('code' in error && error.code === STANDALONE_REFUSAL_CODE) {
    if (error.message.startsWith(STANDALONE_REFUSAL_MESSAGE)) return true;
  }
  return 'originalError' in error && isStandaloneRefusal(error.originalError);
}

function hasLabel(error: unknown, label: string): boolean {
  return (
    error instanceof Error &&
    'hasErrorLabel' in error &&
    typeof error.hasErrorLabel === 'function' &&
    error.hasErrorLabel(label) === true
  );
}

/** Whether MongoDB says that the transaction is gone and nothing in it was stored. An error that also says the result is unknown doesn't count. */
export function provesNothingStored(error: unknown): boolean {
  return (
    hasLabel(error, 'TransientTransactionError') &&
    !hasLabel(error, 'UnknownTransactionCommitResult')
  );
}

export function transactionUnsupportedError(cause: unknown): StructuredError {
  const docsUrl = docsUrlFor(UNSUPPORTED);
  const fix = `Run MongoDB as a replica set. One member is enough for development, and the data in the server stays. For a server without a password, start mongod with --replSet rs0, then run this once in mongosh: rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] }). If the application reaches the server under another host or port, add directConnection=true to the connection string. The steps for Docker, for mongod and for a server with a password are at ${docsUrl}`;
  return structuredError(
    UNSUPPORTED,
    `MongoDB transactions need a replica set or a sharded cluster, and this server is standalone. Nothing was stored. ${fix}`,
    { fix, docsUrl, cause },
  );
}

const RUN_SEPARATELY = 'Run work that may fail on its own after the outermost transaction.';
const RUN_AGAIN_AFTER_LIMIT =
  'Run the whole transaction again, unless its callback also sends statements outside the transaction. Such a statement can wait for a document that the transaction changed, until the time limit, and is then stored on its own, once more on each run. Send every statement on the context that the callback receives. If the transaction needs more time than the limit, make it shorter.';

/** A callback can throw any value, also one that String() refuses, such as `Object.create(null)`. */
function messageOf(cause: unknown): string {
  let text: string;
  try {
    text = String(cause instanceof Error ? cause.message : cause);
  } catch {
    text = 'a value that has no text';
  }
  return text.replace(/\.?$/, '.');
}

/** The error of a standalone server, or of an inner transaction that was still open, already says what happened and what to change. */
function rolledBackByKnownMistake(cause: unknown): StructuredError | undefined {
  if (!isStructuredError(cause)) return undefined;
  const options = { ...ifDefined('fix', cause.fix), cause };
  if (cause.code === UNSUPPORTED) return structuredError(ROLLED_BACK, cause.message, options);
  if (cause.code !== SUSPENDED) return undefined;
  return structuredError(
    ROLLED_BACK,
    `${cause.message} The whole MongoDB transaction was rolled back, and nothing it wrote was stored.`,
    options,
  );
}

function hasCode(error: unknown, code: number): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function fixForFailedStatement(cause: unknown): string {
  if (hasCode(cause, NO_SUCH_TRANSACTION_CODE)) return RUN_AGAIN_AFTER_LIMIT;
  if (provesNothingStored(cause)) {
    return 'MongoDB says that this can succeed on another run. Run the outermost transaction again.';
  }
  if (hasCode(cause, DUPLICATE_KEY_CODE)) {
    return `If the document may exist already, use an upsert, or look for it first. ${RUN_SEPARATELY}`;
  }
  return RUN_SEPARATELY;
}

/** What later work in the transaction rejects with after a statement failed. */
export function rolledBackByStatementError(cause: unknown): StructuredError {
  const fix = fixForFailedStatement(cause);
  return (
    rolledBackByKnownMistake(cause) ??
    structuredError(
      ROLLED_BACK,
      `A statement in this MongoDB transaction failed: ${messageOf(cause)} The whole transaction was rolled back, and nothing it wrote was stored. MongoDB cannot undo a part of a transaction, so catching the error does not save the rest, and neither does an inner transaction. ${fix}`,
      { fix, cause },
    )
  );
}

/** What later work in the transaction rejects with after a callback failed, or returned while an inner transaction was open. */
export function rolledBackByCallbackError(cause: unknown): StructuredError {
  return (
    rolledBackByKnownMistake(cause) ??
    structuredError(
      ROLLED_BACK,
      `The callback of a transaction() call failed: ${messageOf(cause)} The whole MongoDB transaction was rolled back, and nothing it wrote was stored. MongoDB cannot undo a part of a transaction, so catching the error of an inner transaction does not save the rest. ${RUN_SEPARATELY}`,
      { fix: RUN_SEPARATELY, cause },
    )
  );
}

export function transactionClosedError(): StructuredError {
  return structuredError(
    'RUNTIME.TRANSACTION_CLOSED',
    'Cannot use a MongoDB transaction after its commit() or rollback().',
    {
      fix: 'Send every statement, and read every row stream to its end, before the transaction ends.',
    },
  );
}

export function endedByServerError(cause: unknown): StructuredError {
  return structuredError(
    ROLLED_BACK,
    `MongoDB ended the transaction before it was committed, for example because it reached the server's time limit. Nothing the transaction wrote was stored. ${RUN_AGAIN_AFTER_LIMIT}`,
    { fix: RUN_AGAIN_AFTER_LIMIT, cause },
  );
}
