import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { fuzzystrmatchPackMeta } from '../core/descriptor-meta';
import { fuzzystrmatchQueryOperations } from '../core/query-operations';

const fuzzystrmatchRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: fuzzystrmatchPackMeta.id,
  version: fuzzystrmatchPackMeta.version,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  codecs: () => [],
  queryOperations: () => fuzzystrmatchQueryOperations(),
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export default fuzzystrmatchRuntimeDescriptor;
