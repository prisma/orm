import type { Contract } from '@internal/contract/types';
import type {
  ContractSpace,
  ControlDriverInstance,
  ControlFamilyInstance,
  MigrationPackage,
} from '@internal/framework-components/control';
import { APP_SPACE_ID, PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { createContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { executeDbVerify } from '../../src/control-api/operations/db-verify';

function migration(from: string | null, to: string): MigrationPackage {
  return {
    dirName: `to-${to}`,
    metadata: { from, to, migrationHash: `hash-${to}`, providedInvariants: [] },
    ops: [],
  } as unknown as MigrationPackage;
}

const appContract = createContract();
const appRow = {
  storageHash: appContract.storage.storageHash,
  profileHash: appContract.profileHash,
  invariants: [],
};

const installedSpace: ContractSpace = {
  contractJson: createContract(),
  migrations: [migration(null, 'first'), migration('first', 'second')],
  headRef: { hash: 'second', invariants: [] },
};

function verifyWithPrismaRowAt(
  storageHash: string | null,
  options: {
    readonly target?: { readonly prismaContractSpace?: ContractSpace };
    readonly invariants?: readonly string[];
    readonly ledgerTo?: readonly string[];
  } = {},
) {
  const {
    target = { prismaContractSpace: installedSpace },
    invariants = [],
    ledgerTo = [],
  } = options;
  const familyInstance = {
    readAllSignatures: async () =>
      storageHash === null
        ? new Map([[APP_SPACE_ID, appRow]])
        : new Map([[PRISMA_CONTRACT_SPACE_ID, { storageHash, profileHash: 'p', invariants }]]),
    readDatabaseConfig: async () => ({ policies: undefined }),
    readLedger: async ({ space }: { readonly space?: string }) =>
      ledgerTo.map((to) => ({ space, to })),
    deserializeContract: (json: unknown) => json as Contract,
  } as unknown as ControlFamilyInstance<string, unknown>;
  return executeDbVerify({
    driver: {} as ControlDriverInstance<string, string>,
    familyInstance,
    contract: appContract,
    migrationsDir: '/tmp/__test-db-verify-prisma-tables',
    targetId: 'postgres',
    extensions: [],
    frameworkComponents: [],
    mode: 'lenient',
    skipSchema: true,
    skipSignature: false,
    ...target,
  });
}

describe('db verify and the Prisma contract space', () => {
  it("finds nothing when the space's row is at the installed head", async () => {
    expect((await verifyWithPrismaRowAt('second')).assertOk().signatureDrift).toBeNull();
  });

  it('says the tables are behind the installed release and names the command that brings them up to date', async () => {
    const drift = (await verifyWithPrismaRowAt('first')).assertOk().signatureDrift;

    expect({
      code: drift?.code,
      message: drift?.message,
      why: drift?.why,
      nextActions: drift?.nextActions,
      meta: drift?.meta,
    }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      message:
        'The records Prisma keeps for itself in this database are behind the installed release of Prisma',
      why: 'The records Prisma keeps for itself in this database are at contract first, and the installed release keeps them at contract second.',
      nextActions: [
        {
          kind: 'run-command',
          label:
            'In a project that applies migrations, bring the records Prisma keeps for itself up to date with the command it already uses to change its database, which does this before its usual work',
          command: '{bin} db migrate',
        },
        {
          kind: 'run-command',
          label:
            'In a project that changes its database with db update, bring the records Prisma keeps for itself up to date with the command it already uses to change its database, which does this before its usual work',
          command: '{bin} db update',
        },
        {
          kind: 'run-command',
          label:
            'In a project that only signs its database, bring the records Prisma keeps for itself up to date with the command it already uses to change its database, which does this before its usual work',
          command: '{bin} db sign',
        },
      ],
      meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
    });
  });

  it("says the records are behind when the space has no row and the application's row matches", async () => {
    const drift = (await verifyWithPrismaRowAt(null)).assertOk().signatureDrift;

    expect({ code: drift?.code, why: drift?.why, meta: drift?.meta }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      why: 'Prisma has not yet set up the records it keeps for itself in this database, which the installed release keeps at contract second.',
      meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
    });
  });

  it('finds nothing when a later release of this major version brought the row further', async () => {
    const verified = await verifyWithPrismaRowAt('third', {
      ledgerTo: ['first', 'second', 'third'],
    });

    expect(verified.assertOk().signatureDrift).toBeNull();
  });

  it('reports what a command that changes the database would refuse when the ledger never recorded the installed head', async () => {
    const drift = (
      await verifyWithPrismaRowAt('third', { ledgerTo: ['first', 'third'] })
    ).assertOk().signatureDrift;

    expect({ code: drift?.code, meta: drift?.meta }).toEqual({
      code: 'MIGRATION.INSTALLED_SPACE_UNREACHABLE',
      meta: {
        spaceId: PRISMA_CONTRACT_SPACE_ID,
        signature: { storageHash: 'third' },
        headRefHash: 'second',
        reason: 'unknownContract',
      },
    });
  });

  it('reports a row a later major version wrote, though the ledger recorded the installed head', async () => {
    const drift = (
      await verifyWithPrismaRowAt('third', {
        invariants: ['_prisma:major-9'],
        ledgerTo: ['first', 'second', 'third'],
      })
    ).assertOk().signatureDrift;

    expect({ code: drift?.code, reason: drift?.meta?.['reason'] }).toEqual({
      code: 'MIGRATION.INSTALLED_SPACE_UNREACHABLE',
      reason: 'laterMajor',
    });
  });

  it('does not report the row as one of a space the project does not declare on a target that carries no space', async () => {
    expect(
      (await verifyWithPrismaRowAt('first', { target: {} })).assertOk().signatureDrift,
    ).toBeNull();
  });
});
