import { APP_SPACE_ID, PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPostgresControlAdapter } from '../helpers/test-control-adapter';
import {
  releaseCandidatePrismaTables,
  releaseCandidateRows,
} from './fixtures/release-candidate-prisma-tables';
import {
  createDriver,
  createTestDatabase,
  familyInstance,
  type PostgresControlDriver,
  testTimeout,
} from './fixtures/runner-fixtures';

const earlierRelease = expect.objectContaining({
  code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
  message:
    'The records Prisma keeps for itself in this database are behind the installed release of Prisma',
  why: expect.stringContaining('`prisma_contract`'),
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

describe('reading Prisma tables an earlier release wrote', { concurrent: false }, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;
  const adapter = createTestPostgresControlAdapter();

  beforeAll(async () => {
    database = await createTestDatabase();
    driver = await createDriver(database.connectionString);
  }, testTimeout);

  afterAll(async () => {
    await driver.close();
    await database.close();
  }, testTimeout);

  beforeEach(async () => {
    await driver.query('drop schema if exists prisma_contract cascade');
    await driver.query('drop schema if exists prisma cascade');
  }, testTimeout);

  async function createReleaseCandidateTables(): Promise<void> {
    for (const statement of [...releaseCandidatePrismaTables, ...releaseCandidateRows]) {
      await driver.query(statement);
    }
  }

  describe('on a database a release candidate set up', () => {
    beforeEach(createReleaseCandidateTables, testTimeout);

    it('refuses to read every signature row', { timeout: testTimeout }, async () => {
      await expect(familyInstance.readAllSignatures({ driver })).rejects.toEqual(earlierRelease);
    });

    it("refuses to read a space's signature row", { timeout: testTimeout }, async () => {
      await expect(familyInstance.readSignature({ driver, space: APP_SPACE_ID })).rejects.toEqual(
        earlierRelease,
      );
    });

    it('refuses to read the ledger', { timeout: testTimeout }, async () => {
      await expect(familyInstance.readLedger({ driver })).rejects.toEqual(earlierRelease);
      await expect(familyInstance.readLedger({ driver, space: APP_SPACE_ID })).rejects.toEqual(
        earlierRelease,
      );
    });

    it('reads no row and no ledger entry for the _prisma space, which no earlier release wrote', {
      timeout: testTimeout,
    }, async () => {
      expect({
        signature: await familyInstance.readSignature({ driver, space: PRISMA_CONTRACT_SPACE_ID }),
        ledger: await familyInstance.readLedger({ driver, space: PRISMA_CONTRACT_SPACE_ID }),
        read: await adapter.readSignatureDiscriminated(driver, PRISMA_CONTRACT_SPACE_ID),
      }).toEqual({ signature: null, ledger: [], read: { kind: 'no-table' } });
    });

    it("tells the runtime's signature check the tables are in an earlier release's form", {
      timeout: testTimeout,
    }, async () => {
      expect(await adapter.readSignatureDiscriminated(driver, APP_SPACE_ID)).toEqual({
        kind: 'earlier-contract',
      });
    });
  });

  it('reads an empty database as having no rows', { timeout: testTimeout }, async () => {
    expect({
      signatures: await familyInstance.readAllSignatures({ driver }),
      signature: await familyInstance.readSignature({ driver, space: APP_SPACE_ID }),
      ledger: await familyInstance.readLedger({ driver }),
      read: await adapter.readSignatureDiscriminated(driver, APP_SPACE_ID),
    }).toEqual({ signatures: new Map(), signature: null, ledger: [], read: { kind: 'no-table' } });
  });
});
