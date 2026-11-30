import { isInternalError } from '@prisma/orm-framework/utils/internal-error';
export const isBug = (error: Error) =>
  isInternalError(error) || error.name === 'InternalError';
export function kind(error: Error) {
  switch (error.name) {
    case 'InternalError':
      return 'bug';
  }
}
