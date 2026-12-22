import type {
  CodecControlHooks,
  SqlControlExtensionDescriptor,
} from '@internal/family-sql/control';
import { LTREE_CODEC_ID } from '../core/constants';
import { ltreePackMeta } from '../core/descriptor-meta';
import { ltreeQueryOperations } from '../core/query-operations';

const ltreeControlPlaneHooks: CodecControlHooks = {
  resolveIdentityValue: () => "''",
};

const ltreeExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...ltreePackMeta,
  types: {
    ...ltreePackMeta.types,
    codecTypes: {
      ...ltreePackMeta.types.codecTypes,
      controlPlaneHooks: {
        [LTREE_CODEC_ID]: ltreeControlPlaneHooks,
      },
    },
  },
  queryOperations: () => ltreeQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { ltreeExtensionDescriptor };
export default ltreeExtensionDescriptor;
