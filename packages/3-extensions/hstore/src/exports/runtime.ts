import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { hstorePackMeta } from '../core/descriptor-meta';
import { hstoreQueryOperations } from '../core/query-operations';
import { hstoreCodecRegistry } from '../core/registry';

const hstoreRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: hstorePackMeta.id,
  version: hstorePackMeta.version,
  dataTypes: hstorePackMeta.dataTypes,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(hstoreCodecRegistry.values()),
    },
  },
  codecs: () => Array.from(hstoreCodecRegistry.values()),
  queryOperations: () => hstoreQueryOperations(),
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export default hstoreRuntimeDescriptor;
