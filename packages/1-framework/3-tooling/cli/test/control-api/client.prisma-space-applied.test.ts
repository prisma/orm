import type { ContractSignatureRecord } from '@internal/contract/types';
import type {
  ContractSpace,
  ControlFamilyDescriptor,
  ControlFamilyInstance,
  ControlTargetDescriptor,
  MigrationPackage,
} from '@internal/framework-components/control';
import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { ok } from '@internal/utils/result';
import { createContract } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as ClientModule from '../../src/control-api/client';
import { createMockComponents } from './client-fixtures';

const handed: { operation: string; prismaContractSpaceApplied: unknown }[] = [];

function recording(operation: string) {
  return async (options: { readonly prismaContractSpaceApplied?: boolean }) => {
    handed.push({ operation, prismaContractSpaceApplied: options.prismaContractSpaceApplied });
    return { ok: true, value: {} };
  };
}

const OPERATIONS = {
  dbInit: '../../src/control-api/operations/db-init',
  dbUpdate: '../../src/control-api/operations/db-update',
  migrate: '../../src/control-api/operations/migrate',
} as const;

let createControlClient: typeof ClientModule.createControlClient;

beforeAll(async () => {
  vi.resetModules();
  vi.doMock(OPERATIONS.dbInit, () => ({ executeDbInit: recording('dbInit') }));
  vi.doMock(OPERATIONS.dbUpdate, () => ({ executeDbUpdate: recording('dbUpdate') }));
  vi.doMock(OPERATIONS.migrate, async (importOriginal) => ({
    ...(await importOriginal<object>()),
    executeMigrate: recording('migrate'),
  }));
  ({ createControlClient } = await import('../../src/control-api/client'));
});

afterAll(() => {
  for (const path of Object.values(OPERATIONS)) vi.doUnmock(path);
  vi.resetModules();
});

const HEAD = 'prisma-tables-head';
const createMetadata = {
  from: null,
  to: HEAD,
  providedInvariants: [],
  createdAt: '2026-11-27T00:00:00.000Z',
};
const createOps = [{ id: 'create', label: 'Create', operationClass: 'additive' }] as const;
const prismaSpace: ContractSpace = {
  contractJson: createContract(),
  headRef: { hash: HEAD, invariants: [] },
  migrations: [
    {
      dirName: '20261127T0000_create',
      metadata: {
        ...createMetadata,
        migrationHash: computeMigrationHash(createMetadata, createOps),
      },
      ops: createOps,
    } satisfies MigrationPackage,
  ],
};

const atHead: ContractSignatureRecord = {
  storageHash: HEAD,
  profileHash: 'profile',
  contractJson: null,
  canonicalVersion: null,
  updatedAt: new Date('2026-11-27T00:00:00.000Z'),
  appTag: null,
  meta: {},
  invariants: [],
};

/** A client whose Prisma contract space is behind on a new database, or at its head. */
function clientWhosePrismaSpaceIs(state: 'behind' | 'atHead') {
  const { mockFamilyInstance, mockAdapter, mockDriverDescriptor } = createMockComponents();
  const familyInstance = {
    ...mockFamilyInstance,
    readSignature: async ({ space }: { readonly space: string }) =>
      space === PRISMA_CONTRACT_SPACE_ID && state === 'atHead' ? atHead : null,
    readLedger: async () => [],
    storageNameOf: () => 'object',
    accessChangesOf: () => [],
  } as unknown as ControlFamilyInstance<string, unknown>;
  const family = {
    familyId: 'sql',
    create: () => familyInstance,
  } as unknown as ControlFamilyDescriptor<'sql', ControlFamilyInstance<'sql', unknown>>;
  const target = {
    kind: 'target',
    targetId: 'postgres',
    familyId: 'sql',
    migrations: {
      createRunner: () => ({
        execute: async () =>
          ok({
            perSpaceResults: [
              { space: PRISMA_CONTRACT_SPACE_ID, value: { operationsExecuted: 1 } },
            ],
          }),
      }),
    },
    contractSpace: prismaSpace,
  } as unknown as ControlTargetDescriptor<'sql', 'postgres'>;
  return createControlClient({
    family,
    target,
    adapter: mockAdapter,
    driver: mockDriverDescriptor,
  });
}

const common = {
  contract: JSON.parse(JSON.stringify(createContract())) as unknown,
  migrationsDir: '/work/app/migrations',
  invocation: { cwd: '/work/app', configPath: undefined, dbGiven: false },
  connection: 'postgres://test',
};

async function runEach(state: 'behind' | 'atHead') {
  handed.length = 0;
  await clientWhosePrismaSpaceIs(state).dbInit({ ...common, mode: 'apply' });
  await clientWhosePrismaSpaceIs(state).dbUpdate({
    ...common,
    mode: 'apply',
    answerQuestions: async () => [],
  });
  await clientWhosePrismaSpaceIs(state).migrate(common);
  return [...handed];
}

describe('the control client tells each operation whether it brought the Prisma contract space up to date', () => {
  it('true when it applied a migration of the space', async () => {
    expect(await runEach('behind')).toEqual([
      { operation: 'dbInit', prismaContractSpaceApplied: true },
      { operation: 'dbUpdate', prismaContractSpaceApplied: true },
      { operation: 'migrate', prismaContractSpaceApplied: true },
    ]);
  });

  it('false when the space was already at its head', async () => {
    expect(await runEach('atHead')).toEqual([
      { operation: 'dbInit', prismaContractSpaceApplied: false },
      { operation: 'dbUpdate', prismaContractSpaceApplied: false },
      { operation: 'migrate', prismaContractSpaceApplied: false },
    ]);
  });

  it('true for migrate when its caller updated the space earlier in the same command', async () => {
    handed.length = 0;
    await clientWhosePrismaSpaceIs('atHead').migrate({
      ...common,
      prismaContractSpaceApplied: true,
    });

    expect(handed).toEqual([{ operation: 'migrate', prismaContractSpaceApplied: true }]);
  });

  it('false for a dry run, which leaves the space alone', async () => {
    handed.length = 0;
    await clientWhosePrismaSpaceIs('behind').dbInit({ ...common, mode: 'plan' });
    await clientWhosePrismaSpaceIs('behind').dbUpdate({
      ...common,
      mode: 'plan',
      answerQuestions: async () => [],
    });

    expect(handed).toEqual([
      { operation: 'dbInit', prismaContractSpaceApplied: false },
      { operation: 'dbUpdate', prismaContractSpaceApplied: false },
    ]);
  });
});
