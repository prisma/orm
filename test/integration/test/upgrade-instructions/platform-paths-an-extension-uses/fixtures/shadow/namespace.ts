import * as errors from '@prisma/orm-framework/utils/internal-error';

export const fail = () => new errors.InternalError('x');

export type Failure = errors.InternalError;

export function report(errors: { InternalError: string }): string {
  return errors.InternalError;
}

export function typed(errors: { InternalError: string }): string {
  const copy: typeof errors.InternalError = errors.InternalError;
  return copy;
}
