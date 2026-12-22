import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { pgcryptoPackMeta } from '../core/descriptor-meta';
import { pgcryptoQueryOperations } from '../core/query-operations';

const pgcryptoExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...pgcryptoPackMeta,
  queryOperations: () => pgcryptoQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { pgcryptoExtensionDescriptor };
export default pgcryptoExtensionDescriptor;
