import type { ContractSignatureRecord } from '@internal/contract/types';
import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import type {
  ContractSignatureOperations,
  MongoRunnerDependencies,
} from '@internal/family-mongo/control-adapter';
import {
  compareDatabasePolicies,
  DATABASE_POLICIES_META_KEY,
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  type MigrationOperationPolicy,
  type MigrationPlan,
} from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { MongoContract } from '@internal/mongo-contract';
import type { MongoAdapter, MongoDriver } from '@internal/mongo-lowering';
import type {
  AnyMongoInspectionCommand,
  AnyMongoMigrationOperation,
  MongoInspectionCommandVisitor,
} from '@internal/mongo-query-ast/control';
import { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { MongoMigrationRunner } from '../src/core/migrations/mongo-runner';

const ALL_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

const MIGRATE_ONLY: DatabasePolicies = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-forbidden',
  },
};

const RECONCILE_ONLY: DatabasePolicies = {
  change: ['reconcile'],
  dataProtection: {
    dataLoss: 'data-loss-permitted',
    accessWidening: 'access-widening-permitted',
  },
};

const DEST = 'dest';

class StubInspectionExecutor
  implements MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>
{
  collections: Record<string, unknown>[] = [];

  async listIndexes(_command: AnyMongoInspectionCommand): Promise<Record<string, unknown>[]> {
    return [];
  }

  async listCollections(_command: AnyMongoInspectionCommand): Promise<Record<string, unknown>[]> {
    return this.collections;
  }
}

/** A signature store that writes what the runner asks for, the way the Mongo control adapter does. */
function signatureAt(storageHash: string, meta: Record<string, unknown>): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: DEST,
    contractJson: null,
    canonicalVersion: null,
    updatedAt: new Date(0),
    appTag: null,
    meta,
    invariants: [],
  };
}

class ContractSignatureStore {
  readonly ledger: string[] = [];

  constructor(public signature: ContractSignatureRecord | null = null) {}

  readonly ops: ContractSignatureOperations = {
    signatureLocation: '_prisma_migrations',
    databaseConfigLocation: "the application space's contract signature in _prisma_migrations",
    readSignature: async () => this.signature,
    readDatabaseConfig: async () => ({
      policies: this.signature?.meta[DATABASE_POLICIES_META_KEY],
    }),
    initSignature: async (_space, destination) => {
      this.signature = {
        storageHash: destination.storageHash,
        profileHash: destination.profileHash,
        contractJson: null,
        canonicalVersion: null,
        updatedAt: new Date(0),
        appTag: null,
        meta: destination.databasePolicies ? { policies: destination.databasePolicies } : {},
        invariants: [...(destination.invariants ?? [])],
      };
    },
    updateSignature: async (_space, expectedFrom, destination, checkedPolicies) => {
      if (this.signature?.storageHash !== expectedFrom) return false;
      if (
        checkedPolicies !== undefined &&
        compareDatabasePolicies(
          { policies: this.signature.meta[DATABASE_POLICIES_META_KEY] },
          checkedPolicies,
        ).kind !== 'held'
      ) {
        return false;
      }
      this.signature = {
        ...this.signature,
        storageHash: destination.storageHash,
        profileHash: destination.profileHash,
        meta: destination.databasePolicies
          ? { ...this.signature.meta, policies: destination.databasePolicies }
          : this.signature.meta,
      };
      return true;
    },
    writeLedgerEntry: async (_space, entry) => {
      this.ledger.push(entry.migrationName);
    },
  };
}

function makeDependencies(
  store: ContractSignatureStore,
  inspection = new StubInspectionExecutor(),
  executeDdl: MongoRunnerDependencies['executeDdl'] = async () => {},
): MongoRunnerDependencies {
  return {
    inspectionExecutor: inspection,
    adapter: {} as MongoAdapter,
    driver: {} as MongoDriver,
    executeDdl,
    signatureOps: store.ops,
    introspectSchema: async () => new MongoSchemaIR([], { fromDatabase: false }),
  };
}

function makeRunner(store: ContractSignatureStore, inspection = new StubInspectionExecutor()) {
  return new MongoMigrationRunner(makeDependencies(store, inspection));
}

/** Runs `spaces` through the target's runner, which checks the policies once for the whole run. */
function runSpaces(
  dependencies: MongoRunnerDependencies,
  spaces: ReadonlyArray<{
    readonly space: string;
    readonly plan: MigrationPlan;
    readonly migrationEdges: readonly AggregateMigrationEdgeRef[];
    readonly databasePolicies?: DatabasePolicies;
  }>,
  expectedDatabasePolicies: DatabasePolicies,
  executionChecks = { prechecks: false, postchecks: false, idempotencyChecks: false },
) {
  const family = {
    createRunnerDependencies: () => dependencies,
    signatureLocation: '_prisma_migrations',
    databaseConfigLocation: "the application space's contract signature in _prisma_migrations",
  } as unknown as MongoControlFamilyInstance;
  return mongoTargetDescriptor.migrations.createRunner(family).execute({
    driver: {} as never,
    perSpaceOptions: spaces.map((space) => ({
      ...space,
      driver: {} as never,
      destinationContract: makeContract(),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks,
    })),
    expectedDatabasePolicies,
  });
}

function makeContract(): MongoContract {
  return {
    profileHash: DEST,
    storage: {
      storageHash: DEST,
      namespaces: {
        __unbound__: { id: '__unbound__', kind: 'mongo-namespace', entries: { collection: {} } },
      },
    },
  } as unknown as MongoContract;
}

function makePlan(
  ops: readonly AnyMongoMigrationOperation[],
  origin: string | null,
): MigrationPlan {
  return {
    targetId: 'mongo',
    origin: origin === null ? null : { storageHash: origin },
    destination: { storageHash: DEST },
    operations: JSON.parse(serializeMongoOps(ops)) as MigrationPlan['operations'],
  };
}

function edge(from: string, to: string, name: string): AggregateMigrationEdgeRef {
  return { migrationHash: name, dirName: name, from, to, operationCount: 1 };
}

function run(
  runner: MongoMigrationRunner,
  plan: MigrationPlan,
  migrationEdges: readonly AggregateMigrationEdgeRef[],
  databasePolicies?: DatabasePolicies,
) {
  return runner.execute({
    plan,
    migrationEdges,
    destinationContract: makeContract(),
    policy: ALL_POLICY,
    frameworkComponents: [],
    strictVerification: false,
    executionChecks: { prechecks: true, postchecks: false, idempotencyChecks: false },
    ...ifDefined('databasePolicies', databasePolicies),
  });
}

describe('MongoMigrationRunner database policies', () => {
  it('records the policies with the signature of a first run', async () => {
    const store = new ContractSignatureStore();

    const result = await run(
      makeRunner(store),
      makePlan([createCollection('orders')], null),
      [edge(EMPTY_CONTRACT_HASH, DEST, '001_orders')],
      MIGRATE_ONLY,
    );

    result.assertOk();
    expect(store.signature?.meta).toEqual({ policies: MIGRATE_ONLY });
  });

  it('leaves the policies when a later run does not set them', async () => {
    const store = new ContractSignatureStore(signatureAt('mid', { policies: MIGRATE_ONLY }));

    const result = await run(makeRunner(store), makePlan([createCollection('items')], 'mid'), [
      edge('mid', DEST, '002_items'),
    ]);

    result.assertOk();
    expect({ storageHash: store.signature?.storageHash, meta: store.signature?.meta }).toEqual({
      storageHash: DEST,
      meta: { policies: MIGRATE_ONLY },
    });
  });

  it('writes the signature and no ledger entry for a run with no migrations', async () => {
    const store = new ContractSignatureStore(signatureAt(DEST, {}));

    const result = await run(makeRunner(store), makePlan([], DEST), [], MIGRATE_ONLY);

    result.assertOk();
    expect({ meta: store.signature?.meta, ledger: store.ledger }).toEqual({
      meta: { policies: MIGRATE_ONLY },
      ledger: [],
    });
  });

  it('leaves the policies unchanged when the second of two migrations fails', async () => {
    const store = new ContractSignatureStore(signatureAt('start', { policies: MIGRATE_ONLY }));
    const inspection = new StubInspectionExecutor();
    inspection.collections = [{ name: 'orders' }];

    const result = await run(
      makeRunner(store, inspection),
      makePlan([createCollection('items'), createCollection('orders')], 'start'),
      [edge('start', 'mid', '002_items'), edge('mid', DEST, '003_orders')],
      RECONCILE_ONLY,
    );

    expect(result.assertNotOk().code).toBe('MIGRATION.PRECHECK_FAILED');
    expect({ storageHash: store.signature?.storageHash, meta: store.signature?.meta }).toEqual({
      storageHash: 'start',
      meta: { policies: MIGRATE_ONLY },
    });
  });

  it('records the policies and writes no ledger entry for a db update that changes nothing', async () => {
    const store = new ContractSignatureStore(signatureAt(DEST, {}));

    const result = await run(
      makeRunner(store),
      makePlan([], DEST),
      [{ migrationHash: DEST, dirName: '', from: DEST, to: DEST, operationCount: 0 }],
      MIGRATE_ONLY,
    );

    result.assertOk();
    expect({ meta: store.signature?.meta, ledger: store.ledger }).toEqual({
      meta: { policies: MIGRATE_ONLY },
      ledger: [],
    });
  });

  it('fails as a concurrent change, before the first space runs an operation, when the policies moved after the caller checked them', async () => {
    const store = new ContractSignatureStore(signatureAt('start', { policies: MIGRATE_ONLY }));
    const commands: unknown[] = [];

    const result = await runSpaces(
      makeDependencies(store, undefined, async (command) => {
        commands.push(command);
      }),
      [
        {
          space: 'audit',
          plan: { ...makePlan([createCollection('audit_log')], null), spaceId: 'audit' },
          migrationEdges: [edge(EMPTY_CONTRACT_HASH, DEST, '001_audit')],
        },
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
          databasePolicies: RECONCILE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.SIGNATURE_CAS_FAILURE',
      meta: {
        reason: 'databasePolicies',
        databaseUnchanged: true,
        checkedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
        foundDatabasePolicies: MIGRATE_ONLY,
      },
    });
    expect({ commands, storageHash: store.signature?.storageHash }).toEqual({
      commands: [],
      storageHash: 'start',
    });
  });

  it('leaves the application signature when its policies move after the check, swapping only while it stores the checked ones', async () => {
    const store = new ContractSignatureStore(signatureAt('start', {}));

    const result = await runSpaces(
      makeDependencies(store, undefined, async () => {
        if (store.signature !== null) {
          store.signature = { ...store.signature, meta: { policies: MIGRATE_ONLY } };
        }
      }),
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
          databasePolicies: RECONCILE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.SIGNATURE_CAS_FAILURE',
      meta: { reason: 'databasePolicies', foundDatabasePolicies: MIGRATE_ONLY },
    });
    expect({ storageHash: store.signature?.storageHash, meta: store.signature?.meta }).toEqual({
      storageHash: 'start',
      meta: { policies: MIGRATE_ONLY },
    });
  });

  it('reports policies that become unreadable after the check as corrupt policies, not a moved storage hash', async () => {
    const store = new ContractSignatureStore(signatureAt('start', {}));

    await expect(
      runSpaces(
        makeDependencies(store, undefined, async () => {
          if (store.signature !== null)
            store.signature = { ...store.signature, meta: { policies: 'strict' } };
        }),
        [
          {
            space: 'app',
            plan: makePlan([createCollection('items')], 'start'),
            migrationEdges: [edge('start', DEST, '002_items')],
          },
        ],
        DEFAULT_DATABASE_POLICIES,
      ),
    ).rejects.toMatchObject({ code: 'CONTRACT.DATABASE_POLICIES_CORRUPT' });
    expect(store.signature?.storageHash).toBe('start');
  });

  it('writes the signature when another process stored the same policies in another form', async () => {
    const store = new ContractSignatureStore(signatureAt('start', {}));

    const result = await runSpaces(
      makeDependencies(store, undefined, async () => {
        if (store.signature !== null) {
          store.signature = { ...store.signature, meta: { policies: DEFAULT_DATABASE_POLICIES } };
        }
      }),
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
          databasePolicies: RECONCILE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
    );

    result.assertOk();
    expect({ storageHash: store.signature?.storageHash, meta: store.signature?.meta }).toEqual({
      storageHash: DEST,
      meta: { policies: RECONCILE_ONLY },
    });
  });

  it('says the signature was changed and changed back when the swap fails while the signature holds the hash and the policies', async () => {
    const store = new ContractSignatureStore(signatureAt('start', {}));
    const dependencies = makeDependencies(store);

    const result = await runSpaces(
      { ...dependencies, signatureOps: { ...store.ops, updateSignature: async () => false } },
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
        },
      ],
      DEFAULT_DATABASE_POLICIES,
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.SIGNATURE_CAS_FAILURE',
      why: expect.stringContaining(
        'Another process changed the contract signature and changed it back while this run was writing it. Run the command again.',
      ),
      meta: { reason: 'signatureChanged', space: 'app', expectedStorageHash: 'start' },
    });
  });

  it('reports policies it cannot read as corrupt policies, naming where they are recorded', async () => {
    const store = new ContractSignatureStore(signatureAt('start', { policies: 'strict' }));

    await expect(
      runSpaces(
        makeDependencies(store),
        [{ space: 'app', plan: makePlan([], 'start'), migrationEdges: [] }],
        DEFAULT_DATABASE_POLICIES,
      ),
    ).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_CORRUPT',
      meta: {
        databaseConfigLocation: "the application space's contract signature in _prisma_migrations",
      },
    });
  });

  it("guards the application space's signature with the policies in force, and leaves an extension space's signature unguarded", async () => {
    const appStore = new ContractSignatureStore(signatureAt('start', { policies: MIGRATE_ONLY }));
    const extensionStore = new ContractSignatureStore(signatureAt('start', {}));
    const runWith = (
      store: ContractSignatureStore,
      policiesInForce: DatabasePolicies,
      spaceId?: string,
    ) =>
      makeRunner(store).execute({
        plan: {
          ...makePlan([createCollection('items')], 'start'),
          ...ifDefined('spaceId', spaceId),
        },
        migrationEdges: [edge('start', DEST, '002_items')],
        destinationContract: makeContract(),
        policy: ALL_POLICY,
        frameworkComponents: [],
        strictVerification: false,
        executionChecks: { prechecks: false, postchecks: false, idempotencyChecks: false },
        policiesInForce,
      });

    const app = await runWith(appStore, DEFAULT_DATABASE_POLICIES);
    const extension = await runWith(extensionStore, MIGRATE_ONLY, 'audit');

    expect({
      app: app.ok ? 'applied' : app.failure.meta?.['reason'],
      appHash: appStore.signature?.storageHash,
      extension: extension.ok ? 'applied' : extension.failure,
      extensionHash: extensionStore.signature?.storageHash,
    }).toEqual({
      app: 'databasePolicies',
      appHash: 'start',
      extension: 'applied',
      extensionHash: DEST,
    });
  });

  it("gives an extension space's refusal the ways the database's policies permit, as the application space's", async () => {
    const store = new ContractSignatureStore(signatureAt('start', { policies: MIGRATE_ONLY }));
    const inspection = new StubInspectionExecutor();
    inspection.collections = [{ name: 'audit_log' }];

    const result = await runSpaces(
      makeDependencies(store, inspection),
      [
        {
          space: 'audit',
          plan: {
            ...makePlan([{ ...createCollection('audit_log'), postcheck: [] }], 'start'),
            spaceId: 'audit',
          },
          migrationEdges: [edge('start', DEST, '001_audit')],
        },
      ],
      MIGRATE_ONLY,
      { prechecks: true, postchecks: true, idempotencyChecks: true },
    );

    const failure = result.assertNotOk();
    expect(failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringContaining('moving the collection aside'),
    });
    expect(failure.why).not.toContain('db sign');
  });
});
