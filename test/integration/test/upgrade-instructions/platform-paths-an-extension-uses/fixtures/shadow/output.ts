import { InvariantError } from '@prisma/orm-framework/utils/invariant-error';

export function read({ InternalError }: Record<string, string>): string | undefined {
  return InternalError;
}

export const fail = () => new InvariantError('x');

export class Failing extends InvariantError {
  check(): never {
    throw new InvariantError('y');
  }
}
