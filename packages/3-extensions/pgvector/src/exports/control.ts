/**
 * Control-plane descriptor for the pgvector extension.
 *
 * **Contract-space package layout.** The extension's contract
 * + migrations are emitted by the same pipeline application authors use:
 *
 *   `prisma contract emit` → `<package>/src/contract.{json,d.ts}`
 *   `prisma migration plan` → `<package>/migrations/<dir>/...`
 *
 * The descriptor wires those JSON artefacts via JSON-import declarations
 * so they flow through the consuming application's module resolver
 * without filesystem assumptions, and synthesises the canonical
 * {@link import('@internal/framework-components/control').MigrationPackage}
 * shape for the framework's runner / verifier to consume. Readers in
 * `@internal/migration-tools` add `dirPath` when loading from disk
 * (`OnDiskMigrationPackage`); descriptor-bundled packages do not need
 * it because the framework reads them directly from the descriptor.
 *
 * Wired surfaces:
 *
 *   - `contractSpace.{contractJson,migrations,headRef}` — sourced from
 *     the on-disk artefacts emitted by `build:contract-space`.
 *
 * @see docs/architecture docs/adrs/ADR 212 - Contract spaces.md
 *   (contract-space package layout convention).
 */

import type { Contract } from '@internal/contract/types';
import type {
  CodecControlHooks,
  SqlControlExtensionDescriptor,
} from '@internal/family-sql/control';
import { contractSpaceFromJson } from '@internal/migration-tools/spaces';
import type { SqlStorage } from '@internal/sql-contract/types';
import baselineMetadata from '../../migrations/20260601T0000_install_vector_extension/migration.json' with {
  type: 'json',
};
import baselineOps from '../../migrations/20260601T0000_install_vector_extension/ops.json' with {
  type: 'json',
};
import installMetadata from '../../migrations/20261029T1342_create_vector_extension/migration.json' with {
  type: 'json',
};
import installOps from '../../migrations/20261029T1342_create_vector_extension/ops.json' with {
  type: 'json',
};
import upgradeMetadata from '../../migrations/20261029T1342_declare_vector_extension/migration.json' with {
  type: 'json',
};
import upgradeOps from '../../migrations/20261029T1342_declare_vector_extension/ops.json' with {
  type: 'json',
};
import searchPathMetadata from '../../migrations/20261106T1035_find_vector_on_search_path/migration.json' with {
  type: 'json',
};
import searchPathOps from '../../migrations/20261106T1035_find_vector_on_search_path/ops.json' with {
  type: 'json',
};
import searchPathInstallMetadata from '../../migrations/20261106T1401_install_vector_on_search_path/migration.json' with {
  type: 'json',
};
import searchPathInstallOps from '../../migrations/20261106T1401_install_vector_on_search_path/ops.json' with {
  type: 'json',
};
import headRef from '../../migrations/refs/head.json' with { type: 'json' };
import endContract9b6222c7 from '../../migrations/snapshots/9b6222c72679e44d63da5530c9f7bf673a409bc08bfa8033374c6d0ae3c55086/contract.json' with {
  type: 'json',
};
import endContract06be3fca from '../../migrations/snapshots/06be3fca5f7ad79098916786c57933769d0171b83b6bad2643341ef35f02ffea/contract.json' with {
  type: 'json',
};
import endContractc813e7b2 from '../../migrations/snapshots/c813e7b2ab6a2be80a4828441d01e59862909c202cb5a5c664690c3ce56533e9/contract.json' with {
  type: 'json',
};
import contractJson from '../contract.json' with { type: 'json' };
import {
  PGVECTOR_BASELINE_MIGRATION_NAME,
  PGVECTOR_INSTALL_MIGRATION_NAME,
  PGVECTOR_SEARCH_PATH_INSTALL_MIGRATION_NAME,
  PGVECTOR_SEARCH_PATH_MIGRATION_NAME,
  PGVECTOR_SPACE_ID,
  PGVECTOR_UPGRADE_MIGRATION_NAME,
} from '../core/contract-space-constants';
import { pgvectorPackMeta, pgvectorQueryOperations } from '../core/descriptor-meta';

const PGVECTOR_CODEC_ID = 'pg/vector@1' as const;

function buildVectorIdentityValue(typeParams: Record<string, unknown> | undefined): string | null {
  const length = typeParams?.['length'];
  if (typeof length !== 'number' || !Number.isInteger(length) || length <= 0) {
    return null;
  }

  const zeroVector = `[${new Array(length).fill('0').join(',')}]`;
  return `'${zeroVector}'::vector`;
}

const vectorControlPlaneHooks: CodecControlHooks = {
  resolveIdentityValue: ({ typeParams }) => buildVectorIdentityValue(typeParams),
};

const pgvectorContractSpace = contractSpaceFromJson<Contract<SqlStorage>>({
  spaceId: PGVECTOR_SPACE_ID,
  contractJson,
  migrations: [
    {
      dirName: PGVECTOR_BASELINE_MIGRATION_NAME,
      metadata: baselineMetadata,
      ops: baselineOps,
      endContractJson: endContract9b6222c7,
    },
    {
      dirName: PGVECTOR_UPGRADE_MIGRATION_NAME,
      metadata: upgradeMetadata,
      ops: upgradeOps,
      endContractJson: endContract06be3fca,
    },
    {
      dirName: PGVECTOR_INSTALL_MIGRATION_NAME,
      metadata: installMetadata,
      ops: installOps,
      endContractJson: endContract06be3fca,
    },
    {
      dirName: PGVECTOR_SEARCH_PATH_MIGRATION_NAME,
      metadata: searchPathMetadata,
      ops: searchPathOps,
      endContractJson: endContractc813e7b2,
    },
    {
      dirName: PGVECTOR_SEARCH_PATH_INSTALL_MIGRATION_NAME,
      metadata: searchPathInstallMetadata,
      ops: searchPathInstallOps,
      endContractJson: endContractc813e7b2,
    },
  ],
  headRef,
});

const pgvectorExtensionDescriptor: SqlControlExtensionDescriptor<'postgres'> = {
  ...pgvectorPackMeta,
  id: PGVECTOR_SPACE_ID,
  contractSpace: pgvectorContractSpace,
  types: {
    ...pgvectorPackMeta.types,
    codecTypes: {
      ...pgvectorPackMeta.types.codecTypes,
      controlPlaneHooks: {
        [PGVECTOR_CODEC_ID]: vectorControlPlaneHooks,
      },
    },
  },
  queryOperations: () => pgvectorQueryOperations(),
  create: () => ({
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
  }),
};

export { pgvectorExtensionDescriptor };
export default pgvectorExtensionDescriptor;
