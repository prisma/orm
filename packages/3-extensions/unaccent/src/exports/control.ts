import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { unaccentPackMeta } from '../core/descriptor-meta';
import { unaccentQueryOperations } from '../core/query-operations';

const unaccentExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...unaccentPackMeta,
  queryOperations: () => unaccentQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { unaccentExtensionDescriptor };
export default unaccentExtensionDescriptor;
