import type { NextAction } from '@internal/utils/structured-error';

export interface DriverRuntimeError extends Error {
  readonly code:
    | 'DRIVER.NOT_CONNECTED'
    | 'DRIVER.ALREADY_CONNECTED'
    | 'DRIVER.MULTIPLE_STATEMENTS'
    | 'DRIVER.PREPARE_FAILED'
    | 'DRIVER.RESULT_ROWS_TAKEN'
    | 'DRIVER.ROWS_NOT_RECEIVED'
    | 'DRIVER.CURSOR_NOT_RETURNED'
    | 'DRIVER.TRANSACTION_ROLLED_BACK'
    | 'DRIVER.TRANSACTION_START_UNCONFIRMED';
  readonly category: 'DRIVER';
  readonly severity: 'error';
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
