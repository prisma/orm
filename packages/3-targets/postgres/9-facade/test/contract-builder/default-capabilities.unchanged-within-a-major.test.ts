import { timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineContract } from '../../src/exports/contract-builder';

// Written out by hand, so that a change to the default, or to the lists it is made of, fails here.
const defaultAsShipped = [
  'conn.interactiveTransactions',
  'db.checkConstraint',
  'db.defaultInInsert',
  'db.distinctOn',
  'db.forKeyShare',
  'db.forNoKeyUpdate',
  'db.forShare',
  'db.forUpdate',
  'db.fullJoin',
  'db.indexNullsOrder',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.lateral',
  'db.lockNowait',
  'db.lockOf',
  'db.lockSkipLocked',
  'db.outerReferencesInDerivedTables',
  'db.returning',
  'db.rightJoin',
  'db.scalarList',
];

describe('what a PostgreSQL contract that lists no capabilities requires, for all of Prisma 8', () => {
  it('is the list the first 8.x release gave it', () => {
    const contract = defineContract({}, () => ({ models: {} }));
    expect([...contract.requiredCapabilities].sort()).toEqual(defaultAsShipped);
  });

  describe('when Prisma supports a newer version', () => {
    beforeAll(() => {
      vi.resetModules();
      vi.doMock('@internal/target-postgres/server-version-range', async (original) => ({
        ...(await original<object>()),
        POSTGRES_NEWEST_VERSION: 19,
      }));
    });

    afterAll(() => {
      vi.doUnmock('@internal/target-postgres/server-version-range');
      vi.resetModules();
    });

    it('stays PostgreSQL 18, and only new projects follow the newer version', async () => {
      expect(await import('../../src/contract/default-required-capability-lists')).toMatchObject({
        defaultRequiredCapabilityLists: ['postgres18', 'postgresDriver'],
        newProjectCapabilityLists: ['postgres19', 'postgresDriver'],
      });
    });

    it(
      'is what the warnings say to write',
      async () => {
        const { capabilitiesBlockNotListed, inDefineContract, requiredCapabilitiesNotListed } =
          await import('../../src/config/required-capabilities-not-listed');
        const warnings = [
          capabilitiesBlockNotListed('contract.prisma'),
          requiredCapabilitiesNotListed(inDefineContract('contract.ts'), 'contract.ts'),
        ];
        expect(warnings.map(({ data }) => data)).toEqual([
          { block: expect.stringContaining('+postgres18\n') },
          {
            line: 'requiredCapabilities: [...postgres18, ...postgresDriver]',
            imports: expect.stringContaining('postgres18, postgresDriver'),
          },
        ]);
      },
      timeouts.coldTransformImport,
    );
  });
});
