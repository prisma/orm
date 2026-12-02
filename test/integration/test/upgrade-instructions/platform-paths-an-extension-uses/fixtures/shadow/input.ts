import { InternalError } from '@prisma/orm-framework/utils/internal-error';

export function read({ InternalError }: Record<string, string>): string | undefined {
  return InternalError;
}

export const fail = () => new InternalError('x');

export class Failing extends InternalError {
  check(): never {
    throw new InternalError('y');
  }
}
