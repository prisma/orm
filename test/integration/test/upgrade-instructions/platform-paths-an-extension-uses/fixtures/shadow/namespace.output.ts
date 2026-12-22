import * as errors from '@prisma/orm-framework/utils/invariant-error';

export const fail = () => new errors.InvariantError('x');

export type Failure = errors.InvariantError;

export function report(errors: { InternalError: string }): string {
  return errors.InternalError;
}

export function typed(errors: { InternalError: string }): string {
  const copy: typeof errors.InternalError = errors.InternalError;
  return copy;
}
