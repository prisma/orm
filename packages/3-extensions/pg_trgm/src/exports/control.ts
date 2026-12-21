import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { pgTrgmPackMeta } from '../core/descriptor-meta';
import { pgTrgmQueryOperations } from '../core/query-operations';

const pgTrgmExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...pgTrgmPackMeta,
  queryOperations: () => pgTrgmQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { pgTrgmExtensionDescriptor };
export default pgTrgmExtensionDescriptor;
