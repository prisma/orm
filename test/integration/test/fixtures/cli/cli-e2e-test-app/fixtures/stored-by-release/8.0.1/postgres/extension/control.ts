import type { SqlControlExtensionDescriptor } from '@prisma/orm-postgres/family/control';
import { contractSpaceFromJson } from '@prisma/orm-postgres/migration-tools/spaces';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };
import metadata from './migrations/app/20261222T1627_create_audit_event/migration.json' with { type: 'json' };
import ops from './migrations/app/20261222T1627_create_audit_event/ops.json' with { type: 'json' };
import headRef from './migrations/app/refs/head.json' with { type: 'json' };

const audit: SqlControlExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'audit',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  contractSpace: contractSpaceFromJson<Contract>({
    spaceId: 'audit',
    contractJson,
    migrations: [{ dirName: '20261222T1627_create_audit_event', metadata, ops, endContractJson: contractJson }],
    headRef,
  }),
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

export default audit;
