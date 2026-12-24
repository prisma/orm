import { ifDefined } from '@internal/utils/defined';
import {
  docsUrlFor,
  isStructuredError,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';

const UNSUPPORTED = 'DRIVER.TRANSACTION_UNSUPPORTED';
const STANDALONE_REFUSAL_CODE = 20;
const STANDALONE_REFUSAL_MESSAGE = 'Transaction numbers are only allowed on a replica set';

// The application's MongoClient can come from another copy of `mongodb`, whose error classes are not ours, so these functions never use instanceof.

/** The `mongodb` package refused an argument. It does so before it sends the first command of a request. */
export function isRefusedArgument(error: unknown): boolean {
  return error instanceof Error && error.name === 'MongoInvalidArgumentError';
}

/** A write hides the server's refusal in `originalError`, behind a message about retryable writes. */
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
export function isTransactionGone(error: unknown): boolean {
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

export function statementFailedError(cause: unknown): StructuredError {
  const rolledBack =
    'The MongoDB transaction was rolled back because a statement in it failed. Nothing the transaction wrote was stored.';
  const reason = `The statement's error: ${cause instanceof Error ? cause.message : String(cause)}`;
  if (isStructuredError(cause) && cause.code === UNSUPPORTED) {
    return structuredError('DRIVER.TRANSACTION_ROLLED_BACK', `${rolledBack} ${reason}`, {
      ...ifDefined('fix', cause.fix),
      cause,
    });
  }
  const fix =
    'Let the error of the failed statement reject the transaction. If the statement fails because a document already exists, use an upsert, or read first.';
  return structuredError('DRIVER.TRANSACTION_ROLLED_BACK', `${rolledBack} ${fix} ${reason}`, {
    fix,
    cause,
  });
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
  const fix =
    'Check first that every statement in the transaction callback is sent on the transaction. One that is not can wait for the transaction until the limit, and is then stored on its own. If the transaction needs more time than the server allows, make it shorter. Otherwise run the whole transaction again.';
  return structuredError(
    'DRIVER.TRANSACTION_ROLLED_BACK',
    `MongoDB ended the transaction before it was committed, for example because it ran longer than the server allows. Nothing the transaction wrote was stored. ${fix}`,
    { fix, cause },
  );
}
