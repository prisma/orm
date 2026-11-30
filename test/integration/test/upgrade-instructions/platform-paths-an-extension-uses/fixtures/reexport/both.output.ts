import { InvariantError } from '@prisma/orm-framework/utils/invariant-error';
export { InvariantError as InternalError } from '@prisma/orm-framework/utils/invariant-error';

export const bug = new InvariantError('unexpected failure');
