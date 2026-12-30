import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { pgTrgmPackMeta } from '../core/descriptor-meta';
import { pgTrgmQueryOperations } from '../core/query-operations';

const pgTrgmRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: pgTrgmPackMeta.id,
  version: pgTrgmPackMeta.version,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  codecs: () => [],
  queryOperations: () => pgTrgmQueryOperations(),
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export default pgTrgmRuntimeDescriptor;
