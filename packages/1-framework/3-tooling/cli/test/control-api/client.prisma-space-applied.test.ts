import type { ContractSignatureRecord } from '@internal/contract/types';
import type {
  ContractSpace,
  ControlFamilyDescriptor,
  ControlFamilyInstance,
  ControlTargetDescriptor,
  MigrationPackage,
} from '@internal/framework-components/control';
import { PRISMA_SPACE_ID } from '@internal/framework-components/control';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { ok } from '@internal/utils/result';
import { createContract } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { createControlClient } from '../../src/control-api/client';
import { createMockComponents } from './client-fixtures';

const handed = vi.hoisted(() => [] as { operation: string; prismaSpaceApplied: unknown }[]);

vi.mock('../../src/control-api/operations/db-init', () => ({
  executeDbInit: async (options: { readonly prismaSpaceApplied?: boolean }) => {
    handed.push({ operation: 'dbInit', prismaSpaceApplied: options.prismaSpaceApplied });
    return { ok: true, value: {} };
  },
}));
vi.mock('../../src/control-api/operations/db-update', () => ({
  executeDbUpdate: async (options: { readonly prismaSpaceApplied?: boolean }) => {
    handed.push({ operation: 'dbUpdate', prismaSpaceApplied: options.prismaSpaceApplied });
    return { ok: true, value: {} };
  },
}));
vi.mock('../../src/control-api/operations/migrate', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  executeMigrate: async (options: { readonly prismaSpaceApplied?: boolean }) => {
    handed.push({ operation: 'migrate', prismaSpaceApplied: options.prismaSpaceApplied });
    return { ok: true, value: {} };
  },
}));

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

/** A client whose Prisma space is behind on a new database, or at its head. */
function clientWhosePrismaSpaceIs(state: 'behind' | 'atHead') {
  const { mockFamilyInstance, mockAdapter, mockDriverDescriptor } = createMockComponents();
  const familyInstance = {
    ...mockFamilyInstance,
    readSignature: async ({ space }: { readonly space: string }) =>
      space === PRISMA_SPACE_ID && state === 'atHead' ? atHead : null,
    readLedger: async () => [],
    storageNameOf: () => 'object',
    accessChangesOf: () => [],
  } as unknown as ControlFamilyInstance<string, unknown>;
  const family = {
    familyId: 'sql',
    create: () => familyInstance,
    // biome-ignore lint/suspicious/noExplicitAny: required for mock flexibility
  } as unknown as ControlFamilyDescriptor<any, any>;
  const target = {
    kind: 'target',
    targetId: 'postgres',
    familyId: 'sql',
    migrations: {
      createRunner: () => ({
        execute: async () =>
          ok({ perSpaceResults: [{ space: PRISMA_SPACE_ID, value: { operationsExecuted: 1 } }] }),
      }),
    },
    contractSpace: prismaSpace,
    // biome-ignore lint/suspicious/noExplicitAny: required for mock flexibility
  } as unknown as ControlTargetDescriptor<any, any, any>;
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

describe('the control client tells each operation whether it brought the Prisma space up to date', () => {
  it('true when it applied a migration of the space', async () => {
    expect(await runEach('behind')).toEqual([
      { operation: 'dbInit', prismaSpaceApplied: true },
      { operation: 'dbUpdate', prismaSpaceApplied: true },
      { operation: 'migrate', prismaSpaceApplied: true },
    ]);
  });

  it('false when the space was already at its head', async () => {
    expect(await runEach('atHead')).toEqual([
      { operation: 'dbInit', prismaSpaceApplied: false },
      { operation: 'dbUpdate', prismaSpaceApplied: false },
      { operation: 'migrate', prismaSpaceApplied: false },
    ]);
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
      { operation: 'dbInit', prismaSpaceApplied: false },
      { operation: 'dbUpdate', prismaSpaceApplied: false },
    ]);
  });
});
