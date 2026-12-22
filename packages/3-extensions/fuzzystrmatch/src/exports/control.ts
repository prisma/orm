import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { fuzzystrmatchPackMeta } from '../core/descriptor-meta';
import { fuzzystrmatchQueryOperations } from '../core/query-operations';

const fuzzystrmatchExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...fuzzystrmatchPackMeta,
  queryOperations: () => fuzzystrmatchQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { fuzzystrmatchExtensionDescriptor };
export default fuzzystrmatchExtensionDescriptor;
