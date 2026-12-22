import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { pgcryptoPackMeta } from '../core/descriptor-meta';
import { pgcryptoQueryOperations } from '../core/query-operations';

const pgcryptoRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: pgcryptoPackMeta.id,
  version: pgcryptoPackMeta.version,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  codecs: () => [],
  queryOperations: () => pgcryptoQueryOperations(),
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export default pgcryptoRuntimeDescriptor;
