import type { NextAction } from '@internal/utils/structured-error';

export interface DriverRuntimeError extends Error {
  readonly code:
    | 'DRIVER.NOT_CONNECTED'
    | 'DRIVER.ALREADY_CONNECTED'
    | 'DRIVER.MULTIPLE_STATEMENTS'
    | 'DRIVER.PREPARE_FAILED'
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

export const CHECK_WHAT_WAS_STORED: NextAction = {
  kind: 'user-choice',
  label: 'Check whether the work of that transaction was stored before you run it again.',
};

export const TAKE_ANOTHER_CONNECTION: NextAction = {
  kind: 'user-choice',
  label:
    'Release this connection and take another one. When the client has only one connection, create a new client.',
};

export const CREATE_A_NEW_CLIENT: NextAction = {
  kind: 'user-choice',
  label: 'Create a new client.',
};
