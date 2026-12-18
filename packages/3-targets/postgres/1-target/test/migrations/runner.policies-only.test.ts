import {
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { SqlControlFamilyInstance } from '@internal/family-sql/control';
import { createMigrationPlan, INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { type SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import type { PostgresPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createPostgresMigrationRunner } from '../../src/core/migrations/runner';
import { PostgresSchema } from '../../src/core/postgres-schema';

const MIGRATE_ONLY: DatabasePolicies = { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] };

const contract: Contract<SqlStorage> = {
  target: 'postgres',
  targetFamily: 'sql',
  profileHash: profileHash('app-profile'),
  storage: new SqlStorage({
    storageHash: coreHash('app'),
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: new PostgresSchema({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: {} },
      }),
    },
  }),
  roots: {},
  domain: applicationDomainOf({ models: {} }),
  requiredCapabilities: [],
  extensions: {},
  meta: {},
};

const destination = {
  storageHash: contract.storage.storageHash,
  profileHash: contract.profileHash,
};

/** A family whose application signature is already at the contract, recording the writes the runner asks of it. */
function familyAtDestination() {
  const writes: string[] = [];
  const family = {
    signatureLocation: 'prisma.signatures',
    readSignature: async () => ({
      ...destination,
      updatedAt: new Date(0),
      invariants: [],
    }),
    introspect: async () => ({}),
    verifySchema: () => ({ ok: true }),
    initSignature: async () => {
      writes.push('initSignature');
    },
    updateSignature: async () => {
      writes.push('updateSignature');
      return true;
    },
    writeLedgerEntry: async () => {
      writes.push('writeLedgerEntry');
    },
    recordDatabasePolicies: async ({ policies }: { readonly policies: DatabasePolicies }) => {
      writes.push(`recordDatabasePolicies ${policies.change.join(',')}`);
    },
  } as unknown as SqlControlFamilyInstance;
  return { family, writes };
}

const driver: SqlControlDriverInstance<string> = {
  familyId: 'sql',
  targetId: 'postgres',
  query: async <Row = Record<string, unknown>>(sql: string) => {
    const rows = sql.includes('server_version_num') ? [{ server_version_num: 170000 }] : [];
    return { rows: rows as unknown as Row[] };
  },
  close: async () => {},
};

describe('the PostgreSQL runner on a run that changes only the policies', () => {
  it('records them through the family, and signs nothing and writes no ledger entry', async () => {
    const { family, writes } = familyAtDestination();
    const runner = createPostgresMigrationRunner(family, { 17: [] });

    const result = await runner.execute({
      driver,
      perSpaceOptions: [
        {
          space: 'app',
          driver,
          plan: createMigrationPlan<PostgresPlanTargetDetails>({
            targetId: 'postgres',
            spaceId: 'app',
            origin: destination,
            destination,
            operations: [],
            providedInvariants: [],
          }),
          migrationEdges: [],
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents: [],
          databasePolicies: MIGRATE_ONLY,
        },
      ],
    });

    result.assertOk();
    expect(writes).toEqual(['recordDatabasePolicies migrate']);
  });
});

describe('the PostgreSQL runner given leftover signatures', () => {
  const leftover = [{ space: 'pgvector', storageHash: 'h' }];

  function recordingRun(options: { readonly fail: boolean }) {
    const events: string[] = [];
    const { family } = familyAtDestination();
    const recordingFamily = {
      ...family,
      readSignature: options.fail ? async () => null : family.readSignature,
      removeLeftoverSignatures: async ({
        signatures,
      }: {
        readonly signatures: readonly { readonly space: string; readonly storageHash: string }[];
      }) => {
        events.push('removeLeftoverSignatures');
        return signatures;
      },
    } as unknown as SqlControlFamilyInstance;
    const recordingDriver: SqlControlDriverInstance<string> = {
      ...driver,
      query: async <Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) => {
        if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) events.push(sql);
        return driver.query<Row>(sql, params);
      },
    };
    const runner = createPostgresMigrationRunner(recordingFamily, { 17: [] });
    const result = runner.execute({
      driver: recordingDriver,
      leftoverSignatures: leftover,
      perSpaceOptions: [
        {
          space: 'app',
          driver: recordingDriver,
          plan: createMigrationPlan<PostgresPlanTargetDetails>({
            targetId: 'postgres',
            spaceId: 'app',
            origin: options.fail ? { storageHash: 'elsewhere' } : destination,
            destination,
            operations: [],
            providedInvariants: [],
          }),
          migrationEdges: [],
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents: [],
          databasePolicies: MIGRATE_ONLY,
        },
      ],
    });
    return { result, events };
  }

  it('removes them in the apply transaction, before the commit, and reports them', async () => {
    const { result, events } = recordingRun({ fail: false });

    const value = (await result).assertOk();
    expect({ events, removed: value.removedSignatures }).toEqual({
      events: ['BEGIN', 'removeLeftoverSignatures', 'COMMIT'],
      removed: leftover,
    });
  });

  it('removes none when the apply fails', async () => {
    const { result, events } = recordingRun({ fail: true });

    expect((await result).ok).toBe(false);
    expect(events).not.toContain('removeLeftoverSignatures');
  });
});
