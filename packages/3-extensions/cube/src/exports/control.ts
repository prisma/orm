import type {
  CodecControlHooks,
  SqlControlExtensionDescriptor,
} from '@internal/family-sql/control';
import { CUBE_CODEC_ID } from '../core/constants';
import { cubePackMeta } from '../core/descriptor-meta';
import { cubeQueryOperations } from '../core/query-operations';

const cubeControlPlaneHooks: CodecControlHooks = {
  resolveIdentityValue: () => "'()'",
};

const cubeExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...cubePackMeta,
  types: {
    ...cubePackMeta.types,
    codecTypes: {
      ...cubePackMeta.types.codecTypes,
      controlPlaneHooks: {
        [CUBE_CODEC_ID]: cubeControlPlaneHooks,
      },
    },
  },
  queryOperations: () => cubeQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export default cubeExtensionDescriptor;
