import type {
  CodecControlHooks,
  SqlControlExtensionDescriptor,
} from '@internal/family-sql/control';
import { POSTGIS_GEOMETRY_CODEC_ID } from '../core/constants';
import { postgisPackMeta, postgisQueryOperations } from '../core/descriptor-meta';

const geometryControlPlaneHooks: CodecControlHooks = {
  // PostGIS has no canonical "identity" geometry; backfilling a
  // non-null column requires the user to supply a valid value, so we
  // don't synthesise one here.
  resolveIdentityValue: () => null,
};

const postgisExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...postgisPackMeta,
  types: {
    ...postgisPackMeta.types,
    codecTypes: {
      ...postgisPackMeta.types.codecTypes,
      controlPlaneHooks: {
        [POSTGIS_GEOMETRY_CODEC_ID]: geometryControlPlaneHooks,
      },
    },
  },
  queryOperations: () => postgisQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { postgisExtensionDescriptor };
export default postgisExtensionDescriptor;
