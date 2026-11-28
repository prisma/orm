import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { createSqlContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { PostgresContractSerializer } from '../src/core/postgres-contract-serializer';
import { postgresCapabilitiesByVersion } from '../src/core/server-version';
import { assertDatabaseCapabilitiesKnown } from '../src/core/unknown-database-capabilities';

function storedContract(requiredCapabilities: Record<string, Record<string, boolean>>) {
  const contract = createSqlContract({
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: { id: UNBOUND_NAMESPACE_ID, entries: { table: {} } },
      },
    },
  });
  return { formatVersion: 1, ...contract, requiredCapabilities };
}

describe('the database capabilities a PostgreSQL contract requires', () => {
  it('are accepted when a version of the table provides each, with any connection capability', () => {
    expect(() =>
      assertDatabaseCapabilitiesKnown(
        {
          db: { ...postgresCapabilitiesByVersion[18].db, returning: false },
          conn: { interactiveTransactions: true, aConnectionFlag: true },
        },
        postgresCapabilitiesByVersion,
      ),
    ).not.toThrow();
  });

  it('are refused, naming the key, when no version of the table provides one', () => {
    expect(() =>
      assertDatabaseCapabilitiesKnown(
        { db: { returning: true, notAThing: true } },
        postgresCapabilitiesByVersion,
      ),
    ).toThrowError(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message:
          "This contract requires a database capability this release of Prisma does not know: `db.notAThing`. Upgrade Prisma, or, if you wrote it, remove it from the contract's required capabilities.",
        meta: { capabilities: ['db.notAThing'] },
      }) as unknown as Error,
    );
  });

  it('are refused, naming every key, when several are unknown', () => {
    expect(() =>
      assertDatabaseCapabilitiesKnown(
        { db: { retuning: true, mergeReturning: true } },
        postgresCapabilitiesByVersion,
      ),
    ).toThrow(
      "This contract requires database capabilities this release of Prisma does not know: `db.retuning` and `db.mergeReturning`. Upgrade Prisma, or, if you wrote them, remove them from the contract's required capabilities.",
    );
  });

  it('ignore a flag the contract turns off', () => {
    expect(() =>
      assertDatabaseCapabilitiesKnown({ db: { notAThing: false } }, postgresCapabilitiesByVersion),
    ).not.toThrow();
  });

  it('are checked when the contract is read', () => {
    const serializer = new PostgresContractSerializer();
    expect(() =>
      serializer.deserializeContract(storedContract({ db: { returning: true } })),
    ).not.toThrow();
    expect(() =>
      serializer.deserializeContract(storedContract({ db: { notAThing: true } })),
    ).toThrow('does not know: `db.notAThing`');
  });
});
