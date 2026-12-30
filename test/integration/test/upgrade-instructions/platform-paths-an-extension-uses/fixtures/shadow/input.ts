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

export function assignDefault(codes: { a?: () => Error }): () => Error {
  let a: (() => Error) | undefined;
  ({ a = InternalError } = codes);
  return a;
}

export function declareDefault(codes: { a?: () => Error }): () => Error {
  const { a = InternalError } = codes;
  return a;
}

export function localDefault(codes: { InternalError?: number }): number {
  const { InternalError = 1 } = codes;
  return InternalError;
}

export function localAssignDefault(codes: { InternalError?: number }): number {
  let InternalError: number;
  ({ InternalError = 1 } = codes);
  return InternalError;
}
