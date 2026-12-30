import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { ltreePackMeta } from '../core/descriptor-meta';
import { ltreeQueryOperations } from '../core/query-operations';
import { ltreeCodecRegistry } from '../core/registry';

const ltreeRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: ltreePackMeta.id,
  version: ltreePackMeta.version,
  dataTypes: ltreePackMeta.dataTypes,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(ltreeCodecRegistry.values()),
    },
  },
  codecs: () => Array.from(ltreeCodecRegistry.values()),
  queryOperations: () => ltreeQueryOperations(),
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export default ltreeRuntimeDescriptor;
