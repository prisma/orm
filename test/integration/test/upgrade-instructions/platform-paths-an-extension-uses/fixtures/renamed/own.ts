export class InternalError extends Error {}

export const isInternalError = (error: unknown): error is InternalError =>
  error instanceof InternalError;
