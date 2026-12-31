import { introspectSchema, MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { asNamespaceId } from '@internal/contract/types';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import type {
  DatabasePolicies,
  MigrationOperationPolicy,
  MigrationPlan,
  MigrationPlanOperation,
  ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  MongoMigrationPlanner,
  MongoMigrationRunner,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';

const controlAdapter = new MongoControlAdapterImpl();
export const NS = asNamespaceId('unbound');
const policy: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

export function closedSchema(fields: readonly string[]) {
  return {
    bsonType: 'object',
    required: ['_id', ...fields],
    properties: Object.fromEntries([
      ['_id', { bsonType: 'objectId' }],
      ...fields.map((field) => [field, { bsonType: 'string' }]),
    ]),
    additionalProperties: false,
  };
}

export interface MigrationRunnerCallbacks {
  onOperationStart?(operation: MigrationPlanOperation): void;
}

export interface ModelSpec {
  /** Left out for a model embedded in another model's documents. */
  readonly collection?: string;
  readonly fields: readonly string[];
  readonly base?: string;
  /** The model whose documents embed this one's. */
  readonly owner?: string;
  /** The codec of each field that is not a string. */
  readonly codecs?: Readonly<Record<string, string>>;
  readonly variants?: Readonly<Record<string, string>>;
  /** The discriminator field of a model with variants; `type` when left out. */
  readonly discriminator?: string;
}

export function contract(
  storageHash: string,
  models: Readonly<Record<string, ModelSpec>>,
  collections: Readonly<Record<string, MongoCollection>>,
): MongoContract {
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'p1',
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    roots: {},
    domain: {
      namespaces: {
        unbound: {
          models: Object.fromEntries(
            Object.entries(models).map(([name, spec]) => [
              name,
              {
                fields: Object.fromEntries(
                  spec.fields.map((field) => [
                    field,
                    {
                      type: { kind: 'scalar', codecId: spec.codecs?.[field] ?? 'mongo/string@1' },
                      nullable: false,
                    },
                  ]),
                ),
                relations: {},
                storage: {
                  ...(spec.collection === undefined ? {} : { collection: spec.collection }),
                  fields: Object.fromEntries(spec.fields.map((field) => [field, { field }])),
                },
                ...(spec.owner === undefined ? {} : { owner: spec.owner }),
                ...(spec.base === undefined
                  ? {}
                  : { base: { namespace: 'unbound', model: spec.base } }),
                ...(spec.variants === undefined
                  ? {}
                  : {
                      discriminator: { field: spec.discriminator ?? 'type' },
                      variants: Object.fromEntries(
                        Object.entries(spec.variants).map(([variant, value]) => [
                          value,
                          { namespace: 'unbound', model: variant },
                        ]),
                      ),
                    }),
              },
            ]),
          ),
        },
      },
    },
    storage: {
      storageHash,
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: { collection: collections },
        },
      },
    },
  } as unknown as MongoContract;
}

export function closedCollection(fields: readonly string[], unique: readonly string[] = []) {
  return new MongoCollection({
    indexes: unique.map((field) => ({
      name: `${field}_1`,
      keys: [{ field, direction: 1 as const }],
      unique: true,
    })),
    validator: {
      jsonSchema: closedSchema(fields),
      validationLevel: 'strict',
      validationAction: 'error',
    },
  });
}

/**
 * Starts a MongoDB replica set for the file, empties the database before each test, and returns
 * the helpers that plan and run against it.
 */
export function useStatementsDatabase(dbName: string) {
  let replSet: MongoMemoryReplSet | undefined;
  let client: MongoClient | undefined;
  let database: Db | undefined;
  const live = (): Db => {
    if (database === undefined) throw new Error('The database is not started');
    return database;
  };
  const connected = (): MongoClient => {
    if (client === undefined) throw new Error('The database is not started');
    return client;
  };

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    database = client.db(dbName);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    const collections = await live().listCollections().toArray();
    for (const col of collections) {
      const name = col['name'] as string;
      if (!name.startsWith('system.')) await live().dropCollection(name);
    }
    await createPrismaCollections(live());
  });

  async function createClosed(
    name: string,
    fields: readonly string[],
    unique: readonly string[],
    documents: readonly Record<string, unknown>[],
  ) {
    await live().createCollection(name, {
      validator: { $jsonSchema: closedSchema(fields) },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    for (const field of unique) {
      await live()
        .collection(name)
        .createIndex({ [field]: 1 }, { unique: true, name: `${field}_1` });
    }
    await live()
      .collection(name)
      .insertMany(documents.map((document) => ({ ...document })));
  }

  /** Signs the database as being at `contract`. */
  async function initSignature(contract: MongoContract) {
    await controlAdapter.initSignature(new MongoControlDriver(live(), connected()), 'app', {
      storageHash: contract.storage.storageHash,
      profileHash: 'p1',
    });
  }

  async function planAndRun(
    from: MongoContract,
    to: MongoContract,
    statements: readonly ResolvedMigrationStatement[] = [],
    frameworkComponents: Parameters<MongoMigrationPlanner['plan']>[0]['frameworkComponents'] = [],
    options: {
      readonly initSignature: boolean;
      /** Plans from the database alone, as `db update` does when the saved contract is missing. */
      readonly withoutOriginContract?: boolean;
      readonly policies?: DatabasePolicies;
    } = { initSignature: true },
  ) {
    if (options.initSignature) await initSignature(from);
    const planned = new MongoMigrationPlanner().plan({
      spaceId: 'app',
      contract: to,
      schema: await introspectSchema(live()),
      policy,
      fromContract: options.withoutOriginContract === true ? null : from,
      origin: { storageHash: from.storage.storageHash },
      statements,
      frameworkComponents,
      snapshotsImportPath: '../../snapshots',
    });
    if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts, null, 2));
    const operations = planned.plan.operations as readonly AnyMongoMigrationOperation[];
    const result = await runOperations(operations, from, to, {
      plan: planned.plan,
      ...(options.policies === undefined ? {} : { policies: options.policies }),
    });
    return { planned, result };
  }

  /** Runs `operations`, serialized as `ops.json` holds them, as the migration from `from` to `to`, or with `plan`, the plan as the planner gave it, as `db update` does. */
  async function runOperations(
    operations: readonly AnyMongoMigrationOperation[],
    from: MongoContract,
    to: MongoContract,
    options: {
      readonly policy?: MigrationOperationPolicy;
      readonly callbacks?: MigrationRunnerCallbacks;
      readonly client?: MongoClient;
      readonly dirName?: string;
      readonly plan?: MigrationPlan;
      readonly policies?: DatabasePolicies;
    } = {},
  ) {
    const client = options.client ?? connected();
    const plan: MigrationPlan = {
      targetId: 'mongo',
      operations: JSON.parse(serializeMongoOps(operations)),
      origin: { storageHash: from.storage.storageHash },
      destination: { storageHash: to.storage.storageHash },
    };
    return new MongoMigrationRunner(
      controlAdapter.createRunnerDependencies(
        new MongoControlDriver(client.db(live().databaseName), client),
      ),
    ).execute({
      plan: options.plan ?? plan,
      migrationEdges: [
        {
          ...buildFabricatedMigrationEdge({
            currentSignatureStorageHash: from.storage.storageHash,
            destinationStorageHash: to.storage.storageHash,
            operationCount: operations.length,
          }),
          ...dirNameOf(options.dirName, operations),
        },
      ],
      destinationContract: to,
      policy: options.policy ?? policy,
      ...(options.callbacks === undefined ? {} : { callbacks: options.callbacks }),
      ...(options.policies === undefined ? {} : { policiesInForce: options.policies }),
      frameworkComponents: [],
    });
  }

  async function furtherPlanLabels(to: MongoContract): Promise<readonly string[]> {
    const planned = new MongoMigrationPlanner().plan({
      spaceId: 'app',
      contract: to,
      schema: await introspectSchema(live()),
      policy,
      fromContract: to,
      origin: { storageHash: to.storage.storageHash },
      statements: [],
      frameworkComponents: [],
      snapshotsImportPath: '../../snapshots',
    });
    if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
    return (planned.plan.operations as readonly AnyMongoMigrationOperation[]).map(
      (operation) => operation.label,
    );
  }

  async function documents(name: string) {
    return live()
      .collection(name)
      .find({}, { projection: { _id: 0 }, sort: { _id: 1 } })
      .toArray();
  }

  const uri = (): string => {
    if (replSet === undefined) throw new Error('The database is not started');
    return replSet.getUri();
  };

  return {
    db: live,
    uri,
    createClosed,
    planAndRun,
    initSignature,
    runOperations,
    furtherPlanLabels,
    documents,
  };
}

/**
 * The migration directory to run `operations` from: the one given, or, for operations with a
 * dataTransform, which only a migration.ts on disk holds, an application migration's.
 */
function dirNameOf(
  dirName: string | undefined,
  operations: readonly AnyMongoMigrationOperation[],
): { readonly dirName?: string } {
  if (dirName !== undefined) return { dirName };
  return operations.some((operation) => operation.operationClass === 'data')
    ? { dirName: '20261201T0000_change' }
    : {};
}
