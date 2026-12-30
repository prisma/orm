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
    | 'DRIVER.TRANSACTION_ROLLED_BACK';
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
  advice?: Pick<StructuredErrorOptions, 'fix' | 'nextActions'>,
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
