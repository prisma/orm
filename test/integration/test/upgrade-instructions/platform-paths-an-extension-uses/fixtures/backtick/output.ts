import { isInvariantError } from '@prisma/orm-framework/utils/invariant-error';
export const isBug = (error: Error) =>
  isInvariantError(error) || error.name === 'InvariantError';
export function kind(error: Error) {
  switch (error.name) {
    case 'InvariantError':
      return 'bug';
  }
}
