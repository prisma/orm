import type { NextAction } from '@internal/utils/structured-error';

export interface DriverRuntimeError extends Error {
  readonly code:
    | 'DRIVER.NOT_CONNECTED'
    | 'DRIVER.ALREADY_CONNECTED'
    | 'DRIVER.MULTIPLE_STATEMENTS'
    | 'DRIVER.PREPARE_FAILED'
    | 'DRIVER.QUERY_TIMEOUT'
    | 'DRIVER.RESULT_ROWS_TAKEN'
    | 'DRIVER.CURSOR_NOT_RETURNED'
    | 'DRIVER.TRANSACTION_ROLLED_BACK';
  readonly category: 'DRIVER';
  readonly severity: 'error';
  readonly why?: string;
  readonly fix?: string;
  readonly nextActions?: readonly NextAction[];
  readonly details?: Record<string, unknown>;
}

export function driverError(
  code: DriverRuntimeError['code'],
  message: string,
  details?: Record<string, unknown>,
): DriverRuntimeError {
  const error = new Error(message);
  Object.defineProperty(error, 'name', {
    value: 'RuntimeError',
    configurable: true,
  });
  return details === undefined
    ? Object.assign(error, {
        code,
        category: 'DRIVER' as const,
        severity: 'error' as const,
      })
    : Object.assign(error, {
        code,
        category: 'DRIVER' as const,
        severity: 'error' as const,
        details,
      });
}

/** Refuses work on a connection that was lost or given up. */
export function notConnectedError(
  message: string,
  why: string,
  nextActions: readonly NextAction[],
): DriverRuntimeError {
  return Object.assign(driverError('DRIVER.NOT_CONNECTED', message), { why, nextActions });
}

/** For a statement that may have run although nobody got its answer. */
export const WHAT_MAY_BE_STORED =
  'Nothing of a transaction is stored before its COMMIT is sent. If the statement was the COMMIT, or ran outside a transaction, what it writes or commits may be stored or not, and neither this error nor Prisma can tell which. In these two cases, if you send the statement or run the transaction again, its work may be stored twice.';

export const TAKE_ANOTHER_CONNECTION: NextAction = {
  kind: 'user-choice',
  label:
    'Release this connection if you took it yourself. The driver does not use it again. Then take another one. When the client has only one connection, create a new client. If you passed it your own pg.Client, call end() on that one and pass a new one.',
};

export const CREATE_A_NEW_CLIENT: NextAction = {
  kind: 'user-choice',
  label:
    'Create a new client. If you passed it your own pg.Client, call end() on that one and pass a new one.',
};

/** Gives the error of pg for a `query_timeout` that passed a code, its cause and what prevents the next case. It stays the same object with the same message, because applications may recognize it by these. */
export function describeQueryTimeout(error: Error): Error {
  if (error.message !== 'Query read timeout' || 'code' in error) return error;
  return Object.assign(error, {
    code: 'DRIVER.QUERY_TIMEOUT' as const,
    category: 'DRIVER' as const,
    severity: 'error' as const,
    why: `The query_timeout of the pg client passed before the statement was done. That does not stop a statement on the server. ${WHAT_MAY_BE_STORED}`,
    nextActions: [
      {
        kind: 'user-choice' as const,
        label:
          "Set PostgreSQL's statement_timeout below query_timeout. The server then stops a slow statement itself and stores nothing of it, except what a procedure has committed before. It does not stop a slow COMMIT. Or set a longer query_timeout.",
      },
    ],
  });
}
