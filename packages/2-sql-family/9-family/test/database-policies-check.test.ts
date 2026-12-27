import { DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import type { SqlControlFamilyInstance } from '../src/core/control-instance';
import { checkDatabasePoliciesHeld } from '../src/core/migrations/database-policies-check';

const driver = {} as SqlControlDriverInstance<string>;

function familyRecording(policies: unknown) {
  const reads: string[] = [];
  const family = {
    databaseConfigLocation: 'the table prisma.config',
    readDatabaseConfig: async () => {
      reads.push('config');
      return { policies };
    },
    readSignature: async () => {
      reads.push('signature');
      return null;
    },
  } as unknown as SqlControlFamilyInstance;
  return { family, reads };
}

describe('checkDatabasePoliciesHeld', () => {
  it("passes when the database's config still records the policies checked, reading no signature", async () => {
    const { family, reads } = familyRecording(undefined);

    const result = await checkDatabasePoliciesHeld(family, driver, DEFAULT_DATABASE_POLICIES);

    expect({ ok: result.ok, reads }).toEqual({ ok: true, reads: ['config'] });
  });

  it('fails as a concurrent change naming the policies found when they moved', async () => {
    const { family } = familyRecording({ change: ['migrate'] });

    const result = await checkDatabasePoliciesHeld(family, driver, DEFAULT_DATABASE_POLICIES);

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      meta: {
        reason: 'databasePolicies',
        checkedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
        foundDatabasePolicies: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] },
      },
    });
  });

  it('throws a corrupt-policies error naming where they are recorded when they cannot be read', async () => {
    const { family } = familyRecording('strict');

    await expect(
      checkDatabasePoliciesHeld(family, driver, DEFAULT_DATABASE_POLICIES),
    ).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_CORRUPT',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Ask whoever owns this database to correct the policies recorded in the table prisma.config. Do not delete them: the database would then read as having the default policies.',
        },
      ],
      meta: { databaseConfigLocation: 'the table prisma.config' },
    });
  });
});
