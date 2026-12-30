import type {
  CodecControlHooks,
  SqlControlExtensionDescriptor,
} from '@internal/family-sql/control';
import { HSTORE_CODEC_ID } from '../core/constants';
import { hstorePackMeta } from '../core/descriptor-meta';
import { hstoreQueryOperations } from '../core/query-operations';

const hstoreControlPlaneHooks: CodecControlHooks = {
  resolveIdentityValue: () => "''",
};

const hstoreExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...hstorePackMeta,
  types: {
    ...hstorePackMeta.types,
    codecTypes: {
      ...hstorePackMeta.types.codecTypes,
      controlPlaneHooks: {
        [HSTORE_CODEC_ID]: hstoreControlPlaneHooks,
      },
    },
  },
  queryOperations: () => hstoreQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export default hstoreExtensionDescriptor;
