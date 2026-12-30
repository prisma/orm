import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { unaccentPackMeta } from '../core/descriptor-meta';
import { unaccentQueryOperations } from '../core/query-operations';

const unaccentRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: unaccentPackMeta.id,
  version: unaccentPackMeta.version,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  codecs: () => [],
  queryOperations: () => unaccentQueryOperations(),
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export default unaccentRuntimeDescriptor;
