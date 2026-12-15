import mariadbAdapter from '@internal/adapter-mariadb/control';
import mariadbDriver from '@internal/driver-mariadb/control';
import mariadbRuntimeDriver from '@internal/driver-mariadb/runtime';
import sql from '@internal/family-sql/control';
import {
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import mariadb from '@internal/mariadb/runtime';
import { contractFromJson } from '@internal/mariadb/static';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import mariadbTarget from '@internal/target-mariadb/control';
import type { Contract } from '../fixtures/mariadb/generated/contract.d';
import contractJson from '../fixtures/mariadb/generated/contract.json' with { type: 'json' };
import type { LiveServer } from '../live-server';

const contract = contractFromJson<Contract>(contractJson);

const controlStack = createControlStack({
  family: sql,
  target: mariadbTarget,
  adapter: mariadbAdapter,
  driver: mariadbDriver,
});

const prismaContractSpace = mariadbTarget.contractSpace;
if (prismaContractSpace === undefined) throw new Error('The target carries no _prisma space.');

export const mariadbLiveServer: LiveServer = {
  displayName: 'MariaDB',
  urlVariable: 'MARIADB_URL',
  contract,
  client: (options) => mariadb({ ...options, contract }),
  controlAdapter: () => mariadbAdapter.create(controlStack),
  prismaContractSpace,
  applyPrismaContractSpace: (driver) =>
    applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace: prismaContractSpace,
      driver,
      familyInstance: sql.create(controlStack),
      migrations: mariadbTarget.migrations,
      frameworkComponents: [mariadbTarget, mariadbAdapter],
    }),
  controlDriver: mariadbDriver,
  runtimeDriver: mariadbRuntimeDriver,
  expected: {
    upsertStatement:
      'INSERT INTO `User` (`email`, `role`) VALUES (?1, ?2) ON DUPLICATE KEY UPDATE `role` = ?3',
    oversizedOrderedInclude: 'returns every row',
    havingAboveExactMean: 'keeps the group',
    writeReadingWrittenTable: 'runs',
    sumPastWidestDecimalIncludedForSeveralParents: 'the largest value',
  },
};
