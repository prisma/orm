import type {
  CodecControlHooks,
  SqlControlExtensionDescriptor,
} from '@internal/family-sql/control';
import { CITEXT_CODEC_ID } from '../core/constants';
import { citextPackMeta } from '../core/descriptor-meta';

const citextControlPlaneHooks: CodecControlHooks = {
  resolveIdentityValue: () => "''",
};

const citextExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...citextPackMeta,
  types: {
    ...citextPackMeta.types,
    codecTypes: {
      ...citextPackMeta.types.codecTypes,
      controlPlaneHooks: {
        [CITEXT_CODEC_ID]: citextControlPlaneHooks,
      },
    },
  },
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { citextExtensionDescriptor };
export default citextExtensionDescriptor;
