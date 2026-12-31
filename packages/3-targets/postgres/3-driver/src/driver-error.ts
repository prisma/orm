import { ifDefined } from '@internal/utils/defined';
import {
  type NextAction,
  type StructuredErrorOptions,
  structuredError,
} from '@internal/utils/structured-error';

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
  advice?: Pick<StructuredErrorOptions, 'why' | 'fix' | 'nextActions'>,
): DriverRuntimeError {
  const error = Object.assign(structuredError(code, message, advice), {
    code,
    category: 'DRIVER' as const,
    severity: 'error' as const,
    ...ifDefined('details', details),
  });
  Object.defineProperty(error, 'name', { value: 'RuntimeError', configurable: true });
  return error;
}

/** Refuses work on a connection that was lost or given up. */
export function notConnectedError(
  message: string,
  why: string,
  nextActions: readonly NextAction[],
): DriverRuntimeError {
  return driverError('DRIVER.NOT_CONNECTED', message, undefined, { why, nextActions });
}

export const CHECK_WHAT_THE_STATEMENT_STORED: NextAction = {
  kind: 'user-choice',
  label:
    'If the statement writes or commits, wait until the server has finished it, and check what was stored, before you run the work again.',
};

export const CHECK_WHAT_THE_TRANSACTION_STORED: NextAction = {
  kind: 'user-choice',
  label:
    'If the last transaction on the connection wrote something, wait until the server has finished it, and check what was stored, before you run its work again.',
};

export const TAKE_ANOTHER_CONNECTION: NextAction = {
  kind: 'user-choice',
  label:
    'Release this connection if you took it yourself, and start again on another one. When the client has only one connection, create a new client.',
};

export const CREATE_A_NEW_CLIENT: NextAction = {
  kind: 'user-choice',
  label: 'Create a new client, with a new pg.Client if you pass one.',
};

/** Gives the error of pg for a `query_timeout` that passed a code, its cause and the next steps. It stays the same object with the same message, because applications may recognize it by these. */
export function describeQueryTimeout(error: Error): Error {
  if (error.message !== 'Query read timeout' || 'code' in error) return error;
  const described = driverError('DRIVER.QUERY_TIMEOUT', error.message, undefined, {
    why: 'The query_timeout of the pg client passed before the statement was done. That does not stop a statement on the server, which may still store what it writes.',
    nextActions: [
      CHECK_WHAT_THE_STATEMENT_STORED,
      {
        kind: 'user-choice',
        label:
          "Set a longer query_timeout, or limit the statement on the server with PostgreSQL's statement_timeout.",
      },
    ],
  });
  return Object.assign(error, described);
}
