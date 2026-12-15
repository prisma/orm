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

export function assignDefault(codes: { a?: () => Error }): () => Error {
  let a: (() => Error) | undefined;
  ({ a = InvariantError } = codes);
  return a;
}

export function declareDefault(codes: { a?: () => Error }): () => Error {
  const { a = InvariantError } = codes;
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
