import postgres from '@prisma/orm-postgres/runtime';

export class InternalError extends Error {
  override name = 'InternalError';
}

export function status(error: Error): number {
  return error.name === 'InternalError' ? 500 : 400;
}

export const client = postgres;
