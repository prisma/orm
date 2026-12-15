import type { Contract } from '@internal/contract/types';
import type {
  CodecControlHooks,
  SqlControlExtensionDescriptor,
} from '@internal/family-sql/control';
import { contractSpaceFromJson } from '@internal/migration-tools/spaces';
import type { SqlStorage } from '@internal/sql-contract/types';
import installMetadata from '../../migrations/20261029T1520_create_citext_extension/migration.json' with {
  type: 'json',
};
import installOps from '../../migrations/20261029T1520_create_citext_extension/ops.json' with {
  type: 'json',
};
import searchPathMetadata from '../../migrations/20261106T1036_find_citext_on_search_path/migration.json' with {
  type: 'json',
};
import searchPathOps from '../../migrations/20261106T1036_find_citext_on_search_path/ops.json' with {
  type: 'json',
};
import searchPathInstallMetadata from '../../migrations/20261106T1401_install_citext_on_search_path/migration.json' with {
  type: 'json',
};
import searchPathInstallOps from '../../migrations/20261106T1401_install_citext_on_search_path/ops.json' with {
  type: 'json',
};
import headRef from '../../migrations/refs/head.json' with { type: 'json' };
import endContract14d7c057 from '../../migrations/snapshots/14d7c0572b82810bc4db485ebc5a470ceea9484b85880740307c37fd8b299b49/contract.json' with {
  type: 'json',
};
import endContract335329ef from '../../migrations/snapshots/335329ef9d5ce10313f1cae729306a3a724efc757a1fa887fac6c09404ff59ed/contract.json' with {
  type: 'json',
};
import contractJson from '../contract.json' with { type: 'json' };
import { CITEXT_CODEC_ID } from '../core/constants';
import {
  CITEXT_INSTALL_MIGRATION_NAME,
  CITEXT_SEARCH_PATH_INSTALL_MIGRATION_NAME,
  CITEXT_SEARCH_PATH_MIGRATION_NAME,
  CITEXT_SPACE_ID,
} from '../core/contract-space-constants';
import { citextPackMeta } from '../core/descriptor-meta';

const citextContractSpace = contractSpaceFromJson<Contract<SqlStorage>>({
  spaceId: CITEXT_SPACE_ID,
  contractJson,
  migrations: [
    {
      dirName: CITEXT_INSTALL_MIGRATION_NAME,
      metadata: installMetadata,
      ops: installOps,
      endContractJson: endContract335329ef,
    },
    {
      dirName: CITEXT_SEARCH_PATH_MIGRATION_NAME,
      metadata: searchPathMetadata,
      ops: searchPathOps,
      endContractJson: endContract14d7c057,
    },
    {
      dirName: CITEXT_SEARCH_PATH_INSTALL_MIGRATION_NAME,
      metadata: searchPathInstallMetadata,
      ops: searchPathInstallOps,
      endContractJson: endContract14d7c057,
    },
  ],
  headRef,
});

const citextControlPlaneHooks: CodecControlHooks = {
  resolveIdentityValue: () => "''",
};

const citextExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...citextPackMeta,
  id: CITEXT_SPACE_ID,
  contractSpace: citextContractSpace,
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
