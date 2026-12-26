import type { ContractSignatureRecord } from '@internal/contract/types';
import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import type {
  MongoRunnerDependencies,
  PrismaCollectionOperations,
} from '@internal/family-mongo/control-adapter';
import {
  compareDatabasePolicies,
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
import { MongoSchemaCollection, MongoSchemaIR } from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { MongoMigrationRunner } from '../src/core/migrations/mongo-runner';
import { recordOps } from './mongo-runner-harness';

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

function signatureAt(storageHash: string): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: DEST,
    updatedAt: new Date(0),
    invariants: [],
  };
}

/** Prisma's own collections as the runner sees them: the signature, the one config document, and the ledger, written the way the Mongo control adapter writes them. */
class PrismaCollectionsStore {
  readonly ledger: string[] = [];
  readonly #ledgerKeys = new Set<string>();
  missing: readonly string[] = [];
  /** The storage hash of each signature of a space other than the one the run applies. */
  readonly otherSignatures = new Map<string, string>();
  /** Whether deleting a signature throws. */
  deleteFails = false;

  constructor(
    public signature: ContractSignatureRecord | null = null,
    public config: unknown = undefined,
  ) {}

  readonly ops: PrismaCollectionOperations = {
    signatureLocation: 'prisma_signatures',
    databaseConfigLocation: 'the collection prisma_config',
    missingPrismaCollections: async () => this.missing,
    readSignature: async () => this.signature,
    readDatabaseConfig: async () => ({ policies: this.config }),
    initSignature: async (_space, destination) => {
      if (this.signature !== null) return false;
      this.signature = {
        ...signatureAt(destination.storageHash),
        profileHash: destination.profileHash,
        invariants: [...(destination.invariants ?? [])],
      };
      return true;
    },
    updateSignature: async (_space, expected, destination) => {
      if (this.signature?.storageHash !== expected.storageHash) return false;
      this.signature = {
        ...this.signature,
        storageHash: destination.storageHash,
        profileHash: destination.profileHash,
        updatedAt: new Date(this.signature.updatedAt.getTime() + 1),
      };
      return true;
    },
    deleteSignature: async (space, storageHash) => {
      if (this.deleteFails) throw new Error('connection lost');
      if (this.otherSignatures.get(space) !== storageHash) return false;
      this.otherSignatures.delete(space);
      return true;
    },
    recordDatabasePolicies: async (policies, checkedPolicies) => {
      if (
        checkedPolicies !== undefined &&
        compareDatabasePolicies({ policies: this.config }, checkedPolicies).kind !== 'held'
      ) {
        return false;
      }
      this.config = policies;
      return true;
    },
    ...recordOps(
      async () => this.signature,
      (storageHash, profileHash) => {
        this.signature = { ...signatureAt(storageHash), profileHash, invariants: [] };
      },
    ),
    writeLedgerEntries: async (space, startedFrom, entries) => {
      for (const entry of entries) {
        const key = [space, startedFrom, entry.from, entry.to, entry.migrationHash].join('\0');
        if (this.#ledgerKeys.has(key)) continue;
        this.#ledgerKeys.add(key);
        this.ledger.push(entry.migrationName);
      }
    },
  };
}

function makeDependencies(
  store: PrismaCollectionsStore,
  inspection = new StubInspectionExecutor(),
  executeDdl: MongoRunnerDependencies['executeDdl'] = async () => {},
): MongoRunnerDependencies {
  return {
    inspectionExecutor: inspection,
    adapter: {} as MongoAdapter,
    driver: {} as MongoDriver,
    executeDdl,
    prismaCollectionOps: store.ops,
    introspectSchema: async () => new MongoSchemaIR([], { fromDatabase: false }),
  };
}

function makeRunner(store: PrismaCollectionsStore, inspection = new StubInspectionExecutor()) {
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
  readAllSignatures: () => Promise<ReadonlyMap<string, ContractSignatureRecord>> = async () =>
    new Map(),
  leftoverSignatures?: readonly { readonly space: string; readonly storageHash: string }[],
) {
  const family = {
    createRunnerDependencies: () => dependencies,
    readAllSignatures,
    signatureLocation: 'prisma_signatures',
    databaseConfigLocation: 'the collection prisma_config',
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
    ...(leftoverSignatures === undefined ? {} : { leftoverSignatures }),
  });
}

function makeContract(): MongoContract {
  return {
    profileHash: DEST,
    storage: {
      storageHash: DEST,
      namespaces: {
        unbound: { id: 'unbound', kind: 'mongo-namespace', entries: { collection: {} } },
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
  it('records the policies in the config after the signature of a first run', async () => {
    const store = new PrismaCollectionsStore();

    const result = await run(
      makeRunner(store),
      makePlan([createCollection('orders')], null),
      [edge(EMPTY_CONTRACT_HASH, DEST, '001_orders')],
      MIGRATE_ONLY,
    );

    result.assertOk();
    expect({ storageHash: store.signature?.storageHash, config: store.config }).toEqual({
      storageHash: DEST,
      config: MIGRATE_ONLY,
    });
  });

  it('leaves the policies when a later run does not set them', async () => {
    const store = new PrismaCollectionsStore(signatureAt('mid'), MIGRATE_ONLY);

    const result = await run(makeRunner(store), makePlan([createCollection('items')], 'mid'), [
      edge('mid', DEST, '002_items'),
    ]);

    result.assertOk();
    expect({ storageHash: store.signature?.storageHash, config: store.config }).toEqual({
      storageHash: DEST,
      config: MIGRATE_ONLY,
    });
  });

  it('records only the policies, and no signature or ledger entry, for a run with no migrations', async () => {
    const signature = signatureAt(DEST);
    const store = new PrismaCollectionsStore(signature);

    const result = await run(makeRunner(store), makePlan([], DEST), [], MIGRATE_ONLY);

    result.assertOk();
    expect({ signature: store.signature, config: store.config, ledger: store.ledger }).toEqual({
      signature,
      config: MIGRATE_ONLY,
      ledger: [],
    });
  });

  it('leaves the policies unchanged when the second of two migrations fails', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'), MIGRATE_ONLY);
    const inspection = new StubInspectionExecutor();
    inspection.collections = [{ name: 'orders' }];

    const result = await run(
      makeRunner(store, inspection),
      makePlan([createCollection('items'), createCollection('orders')], 'start'),
      [edge('start', 'mid', '002_items'), edge('mid', DEST, '003_orders')],
      RECONCILE_ONLY,
    );

    expect(result.assertNotOk().code).toBe('MIGRATION.PRECHECK_FAILED');
    expect({ storageHash: store.signature?.storageHash, config: store.config }).toEqual({
      storageHash: 'mid',
      config: MIGRATE_ONLY,
    });
  });

  it('records the policies and writes no ledger entry for a db update that changes nothing', async () => {
    const store = new PrismaCollectionsStore(signatureAt(DEST));

    const result = await run(
      makeRunner(store),
      makePlan([], DEST),
      [{ migrationHash: DEST, dirName: '', from: DEST, to: DEST, operationCount: 0 }],
      MIGRATE_ONLY,
    );

    result.assertOk();
    expect({ config: store.config, ledger: store.ledger }).toEqual({
      config: MIGRATE_ONLY,
      ledger: [],
    });
  });

  it('fails as a concurrent change, before the first space runs an operation, when the policies moved after the caller checked them', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'), MIGRATE_ONLY);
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
      code: 'MIGRATION.CONCURRENT_CHANGE',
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

  it('writes the signature but not its policies when the policies move during the run, and reports the move', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));

    const result = await runSpaces(
      makeDependencies(store, undefined, async () => {
        store.config = MIGRATE_ONLY;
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
      code: 'MIGRATION.CONCURRENT_CHANGE',
      meta: { reason: 'databasePolicies', foundDatabasePolicies: MIGRATE_ONLY },
    });
    expect({
      storageHash: store.signature?.storageHash,
      config: store.config,
      ledger: store.ledger,
    }).toEqual({ storageHash: DEST, config: MIGRATE_ONLY, ledger: ['002_items'] });
  });

  it('reports a concurrent change when the policies move between its check and its signature write, leaving the signature it wrote', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));

    const result = await runSpaces(
      makeDependencies(store, undefined, async () => {
        store.config = MIGRATE_ONLY;
      }),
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
      code: 'MIGRATION.CONCURRENT_CHANGE',
      meta: { reason: 'databasePolicies', foundDatabasePolicies: MIGRATE_ONLY },
    });
    expect({ storageHash: store.signature?.storageHash, config: store.config }).toEqual({
      storageHash: DEST,
      config: MIGRATE_ONLY,
    });
  });

  it('reports a concurrent change when a run that records only the policies finds the signature moved after its write', async () => {
    const store = new PrismaCollectionsStore(signatureAt(DEST));
    const dependencies = makeDependencies(store);

    const result = await runSpaces(
      {
        ...dependencies,
        prismaCollectionOps: {
          ...store.ops,
          recordDatabasePolicies: async (policies, checked) => {
            const recorded = await store.ops.recordDatabasePolicies(policies, checked);
            store.signature = signatureAt('moved-by-another-run');
            return recorded;
          },
        },
      },
      [
        {
          space: 'app',
          plan: makePlan([], DEST),
          migrationEdges: [],
          databasePolicies: MIGRATE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      meta: {
        reason: 'storageHash',
        expectedStorageHash: DEST,
        foundStorageHash: 'moved-by-another-run',
      },
    });
    expect(store.config).toEqual(MIGRATE_ONLY);
  });

  it('reports no change when nothing moved between the policy write and the signature', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));

    const result = await runSpaces(
      makeDependencies(store),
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
    expect({ storageHash: store.signature?.storageHash, config: store.config }).toEqual({
      storageHash: DEST,
      config: RECONCILE_ONLY,
    });
  });

  it('removes a leftover signature after the last space, and does not take its removal for another process changing it', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));
    store.otherSignatures.set('pgvector', 'leftover-hash');
    const allSignatures = async () =>
      new Map([
        ...(store.signature === null ? [] : [['app', store.signature] as const]),
        ...[...store.otherSignatures].map(([space, hash]) => [space, signatureAt(hash)] as const),
      ]);

    const result = await runSpaces(
      makeDependencies(store),
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
          databasePolicies: RECONCILE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
      undefined,
      allSignatures,
      [
        { space: 'pgvector', storageHash: 'leftover-hash' },
        { space: '_prisma', storageHash: 'leftover-hash' },
      ],
    );

    expect({
      removed: result.assertOk().removedSignatures,
      left: [...store.otherSignatures.keys()],
    }).toEqual({ removed: [{ space: 'pgvector', storageHash: 'leftover-hash' }], left: [] });
  });

  it('keeps a leftover signature that holds the record of an unfinished migration, and reports it', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));
    store.otherSignatures.set('pgvector', 'leftover-hash');
    store.otherSignatures.set('audit', 'audit-hash');
    const dependencies = makeDependencies(store);

    const result = await runSpaces(
      {
        ...dependencies,
        prismaCollectionOps: {
          ...dependencies.prismaCollectionOps,
          deleteSignature: async (space, storageHash) =>
            space !== 'audit' &&
            dependencies.prismaCollectionOps.deleteSignature(space, storageHash),
          readUnfinishedMigration: async (space) => ({
            kind: space === 'audit' ? 'laterForm' : 'none',
          }),
        },
      },
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
        },
      ],
      DEFAULT_DATABASE_POLICIES,
      undefined,
      undefined,
      [
        { space: 'audit', storageHash: 'audit-hash' },
        { space: 'pgvector', storageHash: 'leftover-hash' },
      ],
    );

    const value = result.assertOk();
    expect({
      removed: value.removedSignatures,
      notRemoved: value.signaturesNotRemoved,
      left: [...store.otherSignatures.keys()],
    }).toEqual({
      removed: [{ space: 'pgvector', storageHash: 'leftover-hash' }],
      notRemoved: [
        {
          space: 'audit',
          storageHash: 'audit-hash',
          reason: expect.stringContaining('Add the extension to the project again'),
        },
      ],
      left: ['audit'],
    });
  });

  it('reports the run as applied, removing nothing, when deleting a leftover signature fails after the space was signed', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));
    store.otherSignatures.set('pgvector', 'leftover-hash');
    store.deleteFails = true;

    const result = await runSpaces(
      makeDependencies(store),
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
        },
      ],
      DEFAULT_DATABASE_POLICIES,
      undefined,
      undefined,
      [
        { space: 'pgvector', storageHash: 'leftover-hash' },
        { space: 'citext', storageHash: 'citext-hash' },
      ],
    );

    const value = result.assertOk();
    expect({
      removed: value.removedSignatures,
      notRemoved: value.signaturesNotRemoved,
      signature: store.signature?.storageHash,
      left: [...store.otherSignatures.keys()],
    }).toEqual({
      removed: [],
      notRemoved: [
        { space: 'pgvector', storageHash: 'leftover-hash', reason: 'connection lost' },
        {
          space: 'citext',
          storageHash: 'citext-hash',
          reason: 'Not attempted: removing the signature of space "pgvector" failed first.',
        },
      ],
      signature: DEST,
      left: ['pgvector'],
    });
  });

  it('reports policies that become unreadable during a run that records policies as corrupt policies', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));

    await expect(
      runSpaces(
        makeDependencies(store, undefined, async () => {
          store.config = 'strict';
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
      ),
    ).rejects.toMatchObject({ code: 'CONTRACT.DATABASE_POLICIES_CORRUPT' });
    expect(store.config).toBe('strict');
  });

  it('records the policies when another process stored the same ones in another form', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));

    const result = await runSpaces(
      makeDependencies(store, undefined, async () => {
        store.config = DEFAULT_DATABASE_POLICIES;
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
    expect({ storageHash: store.signature?.storageHash, config: store.config }).toEqual({
      storageHash: DEST,
      config: RECONCILE_ONLY,
    });
  });

  it('says the signature was changed and changed back when the swap fails while the signature holds the hash', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));
    const dependencies = makeDependencies(store);

    const result = await runSpaces(
      {
        ...dependencies,
        prismaCollectionOps: { ...store.ops, updateSignature: async () => false },
      },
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
      code: 'MIGRATION.CONCURRENT_CHANGE',
      why: expect.stringContaining(
        'Another process changed the contract signature and changed it back while this run was writing it. Run the command again.',
      ),
      meta: { reason: 'signatureChanged', spaceId: 'app', expectedStorageHash: 'start' },
    });
  });

  it('reports a signature another process wrote first as a concurrent change', async () => {
    const store = new PrismaCollectionsStore();
    const dependencies = makeDependencies(store);

    const result = await runSpaces(
      {
        ...dependencies,
        prismaCollectionOps: {
          ...store.ops,
          initUnfinishedMigration: async () => {
            store.signature = signatureAt('other');
            return false;
          },
        },
      },
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], null),
          migrationEdges: [edge(EMPTY_CONTRACT_HASH, DEST, '001_items')],
        },
      ],
      DEFAULT_DATABASE_POLICIES,
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      meta: { reason: 'storageHash', spaceId: 'app', foundStorageHash: 'other' },
    });
  });

  it('reports policies it cannot read as corrupt policies, naming where they are recorded', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'), 'strict');

    await expect(
      runSpaces(
        makeDependencies(store),
        [{ space: 'app', plan: makePlan([], 'start'), migrationEdges: [] }],
        DEFAULT_DATABASE_POLICIES,
      ),
    ).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_CORRUPT',
      meta: { databaseConfigLocation: 'the collection prisma_config' },
    });
  });

  it("gives an extension space's refusal the ways the database's policies permit, as the application space's", async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'), MIGRATE_ONLY);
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

describe("MongoMigrationRunner and Prisma's own collections", () => {
  it("refuses a space before any operation while Prisma's own collections are missing", async () => {
    const store = new PrismaCollectionsStore();
    store.missing = ['prisma_signatures', 'prisma_config', 'prisma_ledger'];
    const commands: unknown[] = [];

    const result = await run(
      new MongoMigrationRunner(
        makeDependencies(store, undefined, async (command) => {
          commands.push(command);
        }),
      ),
      makePlan([createCollection('orders')], null),
      [edge(EMPTY_CONTRACT_HASH, DEST, '001_orders')],
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.PRISMA_TABLES_MISSING',
      message:
        "Prisma's own collections are missing from this database: prisma_signatures, prisma_config and prisma_ledger do not exist.",
      meta: { signatureLocation: 'prisma_signatures' },
    });
    expect({ commands, signature: store.signature }).toEqual({ commands: [], signature: null });
  });

  it('reports the error its signature read throws before it looks for missing collections, so a Prisma contract space at its earlier contract reads as behind whichever collections exist', async () => {
    const store = new PrismaCollectionsStore();
    store.missing = ['prisma_config', 'prisma_ledger'];
    const behind = Object.assign(new Error('The records are not up to date'), {
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
    });
    const dependencies = makeDependencies(store);
    const commands: unknown[] = [];

    const error = await run(
      new MongoMigrationRunner({
        ...dependencies,
        executeDdl: async (command) => {
          commands.push(command);
        },
        prismaCollectionOps: {
          ...dependencies.prismaCollectionOps,
          readSignature: async () => {
            throw behind;
          },
        },
      }),
      makePlan([createCollection('orders')], null),
      [edge(EMPTY_CONTRACT_HASH, DEST, '001_orders')],
    ).catch((thrown: unknown) => thrown);

    expect({ code: Object(error).code, commands }).toEqual({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      commands: [],
    });
  });

  it('applies the Prisma contract space while its own collections are missing, since its first migration creates them, and checks its schema no further', async () => {
    const store = new PrismaCollectionsStore();
    store.missing = ['prisma_signatures', 'prisma_config', 'prisma_ledger'];
    const dependencies = {
      ...makeDependencies(store),
      introspectSchema: async () =>
        new MongoSchemaIR([new MongoSchemaCollection({ name: 'stray' })], { fromDatabase: true }),
    };
    const options = (spaceId: string) => ({
      plan: { ...makePlan([], null), spaceId },
      migrationEdges: [
        {
          migrationHash: '001',
          dirName: '001_first',
          from: EMPTY_CONTRACT_HASH,
          to: DEST,
          operationCount: 0,
        },
      ],
      destinationContract: makeContract(),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: true,
      executionChecks: { prechecks: false, postchecks: false, idempotencyChecks: false },
    });

    const prisma = await new MongoMigrationRunner(dependencies).execute(options('_prisma'));
    store.missing = [];
    store.signature = null;
    const app = await new MongoMigrationRunner(dependencies).execute(options('app'));

    expect({
      prisma: prisma.ok ? 'applied' : prisma.failure.code,
      app: app.ok ? 'applied' : app.failure.code,
    }).toEqual({ prisma: 'applied', app: 'MIGRATION.SCHEMA_VERIFY_FAILED' });
  });
});

describe("MongoMigrationRunner, an error thrown while the Prisma contract space's own migration runs", () => {
  const releaseCandidates = [{ name: '_prisma_migrations' }];

  function failingWith(
    error: unknown,
    spaceId: string,
    collections: {
      readonly atStart?: Record<string, unknown>[];
      readonly atFailure?: Record<string, unknown>[];
    } = {},
  ) {
    const { atStart = [], atFailure = atStart } = collections;
    const store = new PrismaCollectionsStore();
    const inspection = new StubInspectionExecutor();
    inspection.collections = atStart;
    return new MongoMigrationRunner(
      makeDependencies(store, inspection, async () => {
        inspection.collections = atFailure;
        throw error;
      }),
    ).execute({
      plan: { ...makePlan([createCollection('prisma_ledger')], null), spaceId },
      migrationEdges: [edge(EMPTY_CONTRACT_HASH, DEST, '001_first')],
      destinationContract: makeContract(),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks: { prechecks: false, postchecks: false, idempotencyChecks: false },
    });
  }

  it.each([
    ['a collection another command created first', 48],
    ['a document another command inserted first', 11000],
  ])('reports %s as a concurrent change', async (_name, code) => {
    const result = await failingWith(Object.assign(new Error('raced'), { code }), '_prisma');

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      why: 'Another command was bringing the records Prisma keeps for itself in this database up to date at the same time. Run the command again: it finishes what is left, and copies nothing twice. The operations that ran before the failure stay applied.',
    });
  });

  it('reports a collection not found as a concurrent change when _prisma_migrations was there when the run began and is gone', async () => {
    const result = await failingWith(
      Object.assign(new Error('ns not found'), { code: 26 }),
      '_prisma',
      { atStart: releaseCandidates, atFailure: [] },
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      why: expect.stringContaining('Run the command again'),
    });
  });

  it('reports a collection not found as it is while _prisma_migrations is still there, since no other command dropped it', async () => {
    const result = await failingWith(
      Object.assign(new Error('ns not found'), { code: 26 }),
      '_prisma',
      { atStart: releaseCandidates },
    );

    expect(result.assertNotOk()).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
  });

  it('reports a collection not found as it is on a database that never had _prisma_migrations, since no other command dropped it', async () => {
    const result = await failingWith(
      Object.assign(new Error('ns not found'), { code: 26 }),
      '_prisma',
    );

    expect(result.assertNotOk()).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED' });
  });

  it("names MongoDB's error in the explanation, which the command prints", async () => {
    const result = await failingWith(
      Object.assign(
        new Error('not authorized on rc to execute command { create: "prisma_ledger" }'),
        {
          name: 'MongoServerError',
          code: 13,
        },
      ),
      '_prisma',
    );

    expect(result.assertNotOk().why).toMatch(
      /^Operation \S+ failed: not authorized on rc to execute command \{ create: "prisma_ledger" \}\. Fix what the error names/,
    );
  });

  it('says the database is unchanged when the server refused the first command of the first operation', async () => {
    const result = await failingWith(
      Object.assign(new Error('not authorized'), { name: 'MongoServerError', code: 13 }),
      '_prisma',
    );

    expect(result.assertNotOk().meta).toMatchObject({ databaseUnchanged: true });
  });

  it('does not say the database is unchanged when the reply to the first command was lost, since it may have run', async () => {
    const result = await failingWith(new Error('connection reset'), '_prisma');

    expect(result.assertNotOk().meta).toMatchObject({ databaseUnchanged: false });
  });

  it('says to run the command again after any other error, since every step skips what an earlier run did', async () => {
    const result = await failingWith(new Error('connection reset'), '_prisma');
    const failure = result.assertNotOk();

    expect({ code: failure.code, why: failure.why }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: 'Operation collection.prisma_ledger.create failed: connection reset. Fix what the error names, then run the command again. Each step of bringing the records Prisma keeps for itself up to date skips what an earlier run did, and copies only what an earlier run did not, so running the command again finishes it. The operations that ran before the failure stay applied.',
    });
  });

  it('does not say the database is unchanged when the reply to the signature write was lost after every operation was skipped', async () => {
    const store = new PrismaCollectionsStore();
    const inspection = new StubInspectionExecutor();
    inspection.collections = [{ name: 'prisma_ledger', type: 'collection', options: {} }];
    const lostReply = async (): Promise<boolean> => {
      throw new Error('connection reset');
    };
    const dependencies = {
      ...makeDependencies(store, inspection),
      prismaCollectionOps: { ...store.ops, initSignature: lostReply },
    };

    const result = await new MongoMigrationRunner(dependencies).execute({
      plan: { ...makePlan([createCollection('prisma_ledger')], null), spaceId: '_prisma' },
      migrationEdges: [edge(EMPTY_CONTRACT_HASH, DEST, '001_first')],
      destinationContract: makeContract(),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks: { prechecks: false, postchecks: true, idempotencyChecks: true },
    });

    expect(result.assertNotOk().meta).toMatchObject({ databaseUnchanged: false });
  });

  it('writes the ledger entry before the signature, and once, when the run after a failed signature write records the same migration', async () => {
    const store = new PrismaCollectionsStore();
    const inspection = new StubInspectionExecutor();
    inspection.collections = [{ name: 'prisma_ledger', type: 'collection', options: {} }];
    const options = {
      plan: { ...makePlan([createCollection('prisma_ledger')], null), spaceId: '_prisma' },
      migrationEdges: [edge(EMPTY_CONTRACT_HASH, DEST, '001_first')],
      destinationContract: makeContract(),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks: { prechecks: false, postchecks: true, idempotencyChecks: true },
    };
    const failing = new MongoMigrationRunner({
      ...makeDependencies(store, inspection),
      prismaCollectionOps: {
        ...store.ops,
        initSignature: async () => {
          throw new Error('connection reset');
        },
      },
    });

    const first = await failing.execute(options);
    const ledgerAfterFirst = [...store.ledger];
    const second = await new MongoMigrationRunner(makeDependencies(store, inspection)).execute(
      options,
    );

    expect({
      first: first.ok ? 'applied' : first.failure.code,
      ledgerAfterFirst,
      second: second.ok ? 'applied' : second.failure.code,
      ledger: store.ledger,
      signature: store.signature?.storageHash,
    }).toEqual({
      first: 'MIGRATION.EXECUTION_FAILED',
      ledgerAfterFirst: ['001_first'],
      second: 'applied',
      ledger: ['001_first'],
      signature: DEST,
    });
  });

  it("leaves an application space's thrown error to the runner's other handling", async () => {
    const raced = Object.assign(new Error('raced'), { code: 48 });

    const failure = (await failingWith(raced, 'app')).assertNotOk();

    expect({ code: failure.code, cause: failure.cause }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      cause: raced,
    });
  });
});

describe('MongoMigrationRunner across spaces, after it records the policies', () => {
  const signaturesOf = (entries: Record<string, string>) =>
    new Map(Object.entries(entries).map(([space, hash]) => [space, signatureAt(hash)]));

  it('reports a concurrent change when another run moved a space this run did not apply', async () => {
    const store = new PrismaCollectionsStore(signatureAt(DEST));
    const reads = [
      signaturesOf({ app: DEST, audit: 'a1' }),
      signaturesOf({ app: DEST, audit: 'a2' }),
    ];

    const result = await runSpaces(
      makeDependencies(store),
      [
        {
          space: 'app',
          plan: makePlan([], DEST),
          migrationEdges: [],
          databasePolicies: MIGRATE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
      undefined,
      async () => reads.shift() ?? new Map(),
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      meta: {
        reason: 'storageHash',
        spaceId: 'audit',
        expectedStorageHash: 'a1',
        foundStorageHash: 'a2',
        databaseUnchanged: false,
      },
    });
  });

  it('reports a concurrent change when another run moved a space in this run whose plan was empty', async () => {
    const store = new PrismaCollectionsStore(signatureAt(DEST));
    const reads = [
      signaturesOf({ app: DEST, audit: DEST }),
      signaturesOf({ app: DEST, audit: 'moved' }),
    ];

    const result = await runSpaces(
      makeDependencies(store),
      [
        {
          space: 'app',
          plan: makePlan([], DEST),
          migrationEdges: [],
          databasePolicies: MIGRATE_ONLY,
        },
        {
          space: 'audit',
          plan: { ...makePlan([], DEST), spaceId: 'audit' },
          migrationEdges: [],
        },
      ],
      DEFAULT_DATABASE_POLICIES,
      undefined,
      async () => reads.shift() ?? new Map(),
    );

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      meta: { spaceId: 'audit', expectedStorageHash: DEST, foundStorageHash: 'moved' },
    });
  });

  it("leaves the Prisma contract space's signature out, since the database's policies do not govern it", async () => {
    const store = new PrismaCollectionsStore(signatureAt(DEST));
    const reads = [
      signaturesOf({ _prisma: 'p1', app: DEST }),
      signaturesOf({ _prisma: 'p2', app: DEST }),
    ];

    const result = await runSpaces(
      makeDependencies(store),
      [
        {
          space: 'app',
          plan: makePlan([], DEST),
          migrationEdges: [],
          databasePolicies: MIGRATE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
      undefined,
      async () => reads.shift() ?? new Map(),
    );

    result.assertOk();
  });

  it('does not count a space it applied itself as moved by another run', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));
    const reads = [signaturesOf({ app: 'start' }), signaturesOf({ app: DEST })];

    const result = await runSpaces(
      makeDependencies(store),
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
          databasePolicies: MIGRATE_ONLY,
        },
      ],
      DEFAULT_DATABASE_POLICIES,
      undefined,
      async () => reads.shift() ?? new Map(),
    );

    result.assertOk();
  });

  it('checks the spaces after the one that recorded new policies against those policies, whatever the order', async () => {
    const store = new PrismaCollectionsStore(signatureAt('start'));

    const result = await runSpaces(
      makeDependencies(store),
      [
        {
          space: 'app',
          plan: makePlan([createCollection('items')], 'start'),
          migrationEdges: [edge('start', DEST, '002_items')],
          databasePolicies: RECONCILE_ONLY,
        },
        {
          space: 'audit',
          plan: { ...makePlan([createCollection('audit_log')], DEST), spaceId: 'audit' },
          migrationEdges: [edge(DEST, DEST, '001_audit')],
        },
      ],
      DEFAULT_DATABASE_POLICIES,
    );

    result.assertOk();
    expect(store.config).toEqual(RECONCILE_ONLY);
  });
});
