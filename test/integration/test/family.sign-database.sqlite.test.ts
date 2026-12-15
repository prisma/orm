import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { integerNumberColumn, textColumn } from '@internal/adapter-sqlite/column-types';
import sqliteAdapter from '@internal/adapter-sqlite/control';
import sqliteDriver from '@internal/driver-sqlite/control';
import sql from '@internal/family-sql/control';
import {
  APP_SPACE_ID,
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import {
  defineContract,
  field,
  model,
  sqlite3_38,
  sqliteDriver as sqliteDriverCapabilities,
} from '@internal/sqlite/contract-builder';
import sqliteTarget from '@internal/target-sqlite/control';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSqlitePrismaTables } from './sqlite-bootstrap';

const familyInstance = sql.create(
  createControlStack({
    family: sql,
    target: sqliteTarget,
    adapter: sqliteAdapter,
    driver: sqliteDriver,
    extensions: [],
  }),
);

const firstContract = familyInstance.deserializeContract(
  sqliteTarget.contractSerializer.serializeContract(
    defineContract({
      requiredCapabilities: [...sqlite3_38, ...sqliteDriverCapabilities],
      models: {
        User: model('User', { fields: { id: field.column(integerNumberColumn).id() } }).sql({
          table: 'user',
        }),
      },
    }),
  ),
);

const secondContract = familyInstance.deserializeContract(
  sqliteTarget.contractSerializer.serializeContract(
    defineContract({
      requiredCapabilities: [...sqlite3_38, ...sqliteDriverCapabilities],
      models: {
        User: model('User', {
          fields: {
            id: field.column(integerNumberColumn).id(),
            email: field.column(textColumn),
          },
        }).sql({ table: 'user' }),
      },
    }),
  ),
);

describe('family instance signSpaces on SQLite', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'pn-sqlite-sign-spaces-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('leaves every signature as it was when a later signature write fails', async () => {
    const driver = await sqliteDriver.create(join(directory, 'test.db'));
    try {
      await createSqlitePrismaTables(driver);
      await familyInstance.signSpaces({
        driver,
        spaces: [{ space: APP_SPACE_ID, contract: firstContract, expected: null }],
      });
      await driver.query(`
        CREATE TRIGGER refuse_extension_signature BEFORE INSERT ON prisma_signatures
        WHEN NEW.space = 'ext'
        BEGIN SELECT RAISE(ABORT, 'signature write refused'); END
      `);

      await expect(
        familyInstance.signSpaces({
          driver,
          spaces: [
            {
              space: APP_SPACE_ID,
              contract: secondContract,
              expected: {
                storageHash: firstContract.storage.storageHash,
                profileHash: firstContract.profileHash,
              },
            },
            { space: 'ext', contract: secondContract, expected: null },
          ],
        }),
      ).rejects.toThrow(/signature write refused/);

      const signatures = await familyInstance.readAllSignatures({ driver });
      expect(
        [...signatures]
          .filter(([space]) => space !== PRISMA_CONTRACT_SPACE_ID)
          .map(([space, signature]) => [space, signature.storageHash]),
      ).toEqual([[APP_SPACE_ID, firstContract.storage.storageHash]]);
      expect(secondContract.storage.storageHash).not.toBe(firstContract.storage.storageHash);
    } finally {
      await driver.close();
    }
  });
});
