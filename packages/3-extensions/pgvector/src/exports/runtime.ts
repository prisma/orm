import type { SqlRuntimeExtensionDescriptor } from '@internal/sql-runtime';
import { pgvectorPackMeta } from '../core/descriptor-meta';
import { pgvectorNearestMethods } from '../core/nearest-collection-method';
import { pgvectorQueryOperations } from '../core/query-operations';
import { pgvectorCodecRegistry } from '../core/registry';

const pgvectorRuntimeDescriptor: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension' as const,
  id: pgvectorPackMeta.id,
  version: pgvectorPackMeta.version,
  dataTypes: pgvectorPackMeta.dataTypes,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  types: {
    aggregateDescriptors: pgvectorPackMeta.types.aggregateDescriptors,
    codecTypes: {
      codecDescriptors: Array.from(pgvectorCodecRegistry.values()),
    },
  },
  codecs: () => Array.from(pgvectorCodecRegistry.values()),
  queryOperations: () => pgvectorQueryOperations(),
  collectionMethods: () => [pgvectorNearestMethods],
  create() {
    return {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
    };
  },
};

export type {
  NearestDistance,
  NearestOptions,
  PgvectorNearestMethods,
} from '../core/nearest-collection-method';
export { pgvectorCodecRegistry };
export default pgvectorRuntimeDescriptor;
