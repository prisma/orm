import mysqlAdapter from '@internal/adapter-mysql/control';
import mysqlDriver from '@internal/driver-mysql/control';
import mysqlRuntimeDriver from '@internal/driver-mysql/runtime';
import sql from '@internal/family-sql/control';
import {
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import mysql from '@internal/mysql/runtime';
import { contractFromJson } from '@internal/mysql/static';
import mysqlTarget from '@internal/target-mysql/control';
import type { Contract } from '../fixtures/mysql/generated/contract.d';
import contractJson from '../fixtures/mysql/generated/contract.json' with { type: 'json' };
import type { LiveServer } from '../live-server';

const contract = contractFromJson<Contract>(contractJson);

const controlStack = createControlStack({
  family: sql,
  target: mysqlTarget,
  adapter: mysqlAdapter,
  driver: mysqlDriver,
});

const prismaContractSpace = mysqlTarget.contractSpace;
if (prismaContractSpace === undefined) throw new Error('The target carries no _prisma space.');

export const mysqlLiveServer: LiveServer = {
  displayName: 'MySQL',
  urlVariable: 'MYSQL_URL',
  contract,
  client: (options) => mysql({ ...options, contract }),
  controlAdapter: () => mysqlAdapter.create(controlStack),
  prismaContractSpace,
  applyPrismaContractSpace: (driver) =>
    applyInstalledContractSpace({
      spaceId: PRISMA_CONTRACT_SPACE_ID,
      contractSpace: prismaContractSpace,
      driver,
      familyInstance: sql.create(controlStack),
      migrations: mysqlTarget.migrations,
      frameworkComponents: [mysqlTarget, mysqlAdapter],
    }),
  controlDriver: mysqlDriver,
  runtimeDriver: mysqlRuntimeDriver,
  expected: {
    upsertStatement:
      'INSERT INTO `User` (`email`, `role`) VALUES (?1, ?2) AS `new` ON DUPLICATE KEY UPDATE `role` = ?3',
    oversizedOrderedInclude: 'fails',
    havingAboveExactMean: 'drops the group',
    writeReadingWrittenTable: 'refused',
    sumPastWidestDecimalIncludedForSeveralParents: 'exact',
  },
};
