import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { cubePackMeta } from '../core/descriptor-meta';
import { cubeQueryOperations } from '../core/query-operations';
import { cubeCodecRegistry } from '../core/registry';

const cubeRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: cubePackMeta.id,
  version: cubePackMeta.version,
  dataTypes: cubePackMeta.dataTypes,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(cubeCodecRegistry.values()),
    },
  },
  codecs: () => Array.from(cubeCodecRegistry.values()),
  queryOperations: () => cubeQueryOperations(),
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export default cubeRuntimeDescriptor;
