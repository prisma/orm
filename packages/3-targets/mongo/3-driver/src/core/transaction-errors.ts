import {
  docsUrlFor,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';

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

/** MongoDB says with this label that the transaction is gone and nothing in it was stored. */
export function isTransactionGone(error: unknown): boolean {
  return (
    error instanceof Error &&
    'hasErrorLabel' in error &&
    typeof error.hasErrorLabel === 'function' &&
    error.hasErrorLabel('TransientTransactionError') === true
  );
}

export function transactionUnsupportedError(cause: unknown): StructuredError {
  const code = 'DRIVER.TRANSACTION_UNSUPPORTED';
  const docsUrl = docsUrlFor(code);
  const fix = `Run MongoDB as a replica set. One member is enough for development, and the data in the server stays: start mongod with --replSet rs0, then run this once in mongosh: rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] }). The steps for Docker and for mongod are at ${docsUrl}`;
  return structuredError(
    code,
    `MongoDB transactions need a replica set or a sharded cluster, and this server is standalone. Nothing was stored. ${fix}`,
    { fix, docsUrl, cause },
  );
}

export function statementFailedError(cause: unknown): StructuredError {
  const fix =
    'Let the error of the failed statement reject the transaction. If the statement fails because a document already exists, use an upsert, or read first.';
  return structuredError(
    'DRIVER.TRANSACTION_ROLLED_BACK',
    `The MongoDB transaction was rolled back because a statement in it failed. Nothing the transaction wrote was stored. ${fix}`,
    { fix, cause },
  );
}

export function endedByServerError(cause: unknown): StructuredError {
  return structuredError(
    'DRIVER.TRANSACTION_ROLLED_BACK',
    'MongoDB ended the transaction before it was committed, for example because it ran longer than the server allows. Nothing the transaction wrote was stored.',
    { fix: 'Run the whole transaction again.', cause },
  );
}
