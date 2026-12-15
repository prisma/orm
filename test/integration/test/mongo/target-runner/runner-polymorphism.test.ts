import { introspectSchema, MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import type { JsonValue } from '@internal/contract/types';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { verifyMongoSchema } from '@internal/family-mongo/schema-verify';
import {
  type AuthoringTypeConstructorDescriptor,
  assembleDataTypeSupport,
} from '@internal/framework-components/authoring';
import {
  type Codec,
  type CodecLookupWithDescriptors,
  createDataTypeLookup,
  type DataTypeValue,
} from '@internal/framework-components/codec';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import type { MigrationPlan } from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { MongoContract } from '@internal/mongo-contract';
import {
  describeUnsupportedMongoAttribute,
  interpretPslDocumentToMongoContract,
  mongoAttributeSpecs,
} from '@internal/mongo-contract-psl';
import { mongoContextInput } from '@internal/mongo-contract-psl/test';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { bindPslSchema } from '@internal/psl-parser/test';
import { mongoDescriptorById } from '@internal/target-mongo/codecs';
import {
  MongoMigrationPlanner,
  MongoMigrationRunner,
  mongoTargetDescriptor,
  serializeMongoOps,
} from '@internal/target-mongo/control';
import { mongoDataTypes } from '@internal/target-mongo/data-types';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient, MongoServerError } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';

const mongoDataTypeLookup = createDataTypeLookup(mongoDataTypes);

const { support: mongoDataTypeSupport } = assembleDataTypeSupport(
  [mongoTargetDescriptor],
  (codecId) => mongoDescriptorById(codecId)?.dataType,
);

function identityCodec(id: string): Codec | undefined {
  const descriptor = mongoDescriptorById(id);
  const type = descriptor === undefined ? undefined : mongoDataTypeLookup.get(descriptor.dataType);
  if (type === undefined) return undefined;
  return {
    id,
    dataType: type,
    toWire: async (v: unknown) => v,
    fromWire: async (w: unknown) => w,
    toDataTypeValue: (v: unknown) => type.valueFrom(v as JsonValue, {}),
    fromDataTypeValue: (value: DataTypeValue) => value.value,
  };
}

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;
const dbName = 'runner_polymorphism_test';

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = new MongoClient(replSet.getUri());
  await client.connect();
  db = client.db(dbName);
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  const collections = await db.listCollections().toArray();
  for (const col of collections) {
    await db.dropCollection(col['name'] as string);
  }
  await createPrismaCollections(db);
});

const mongoScalarTypeDescriptors: ReadonlyMap<string, string> = new Map([
  ['String', 'mongo/string@1'],
  ['Int32', 'mongo/int32@1'],
  ['Bool', 'mongo/bool@1'],
  ['Date', 'mongo/date@1'],
  ['ObjectId', 'mongo/objectId@1'],
  ['Double', 'mongo/double@1'],
]);

const mongoCodecIds: ReadonlySet<string> = new Set(mongoScalarTypeDescriptors.values());

// Without a codec lookup the emitter cannot resolve field BSON types, so the
// derived validator carries empty `properties`. Closed-by-default schemas then
// reject every real field, so the validator must be derived with the lookup
// the production emission path also supplies.
const mongoCodecLookup: CodecLookupWithDescriptors = {
  get(id: string) {
    return mongoCodecIds.has(id) ? identityCodec(id) : undefined;
  },
  descriptorFor: (id: string) => (mongoCodecIds.has(id) ? mongoDescriptorById(id) : undefined),
  renderOutputTypeFor: () => undefined,
};

const polymorphicSchema = `
  model Task {
    id    ObjectId @id @map("_id")
    title String
    type  String

    @@discriminator(type)
    @@map("tasks")
    @@index([title])
  }

  model Bug {
    id       ObjectId @id @map("_id")
    severity String

    @@base(Task, "bug")
    @@unique([severity])
  }

  model Feature {
    id       ObjectId @id @map("_id")
    priority String

    @@base(Task, "feature")
    @@unique([priority])
  }
`;

function makeContractFromPsl(): MongoContract {
  const scalarTypeConstructors: Record<string, AuthoringTypeConstructorDescriptor> =
    Object.fromEntries(
      [...mongoScalarTypeDescriptors].map(([name, codecId]) => [
        name,
        { kind: 'typeConstructor' as const, output: { codecId } },
      ]),
    );
  const bound = bindPslSchema(polymorphicSchema, {
    sourceId: 'polymorphic-schema.prisma',
    context: {
      composedExtensions: [],
      defaultNamespaceId: '__unbound__',
      composedExtensionContracts: new Map(),
      authoringContributions: {
        type: scalarTypeConstructors,
        entityTypes: {},
        pslBlockDescriptors: {},
        modelAttributes: {},
        attributeSpecs: mongoAttributeSpecs,
        dataTypes: mongoDataTypeSupport.entries,
      },
      pslDiagnostics: { describeUnsupportedAttribute: describeUnsupportedMongoAttribute },
      codecLookup: mongoCodecLookup,
      controlMutationDefaults: { defaultFunctionRegistry: new Map(), generatorDescriptors: [] },
      generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
      dataTypes: mongoDataTypeSupport,
      resolvedInputs: [],
    },
  });
  const result = withSeedDiagnostics(
    interpretPslDocumentToMongoContract({
      documents: bound.documents,
      sources: bound.sources,
      symbolTable: bound.symbolTable,
      binder: bound.binder,
      ...mongoContextInput(bound.context),
    }),
    bound.seedDiagnostics,
  );
  if (!result.ok) {
    throw new Error(
      `PSL interpretation failed: ${JSON.stringify(result.failure.diagnostics, null, 2)}`,
    );
  }
  // Same rationale as `makeContract` in `mongo-runner.schema-verify.integration.test.ts`:
  // the planner + runner consult the structural face of MongoContract here, and
  // the interpreter's Contract output is structurally identical for these
  // surfaces. The cast spares us from threading a full type-parameter chain
  // through a test that only cares about the migration path.
  return result.value as unknown as MongoContract;
}

function planForContract(
  contract: MongoContract,
  origin: MongoSchemaIR = new MongoSchemaIR([], { fromDatabase: false }),
): MigrationPlan {
  const planner = new MongoMigrationPlanner();
  const result = planner.plan({
    spaceId: 'app',
    contract,
    schema: origin,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error('Planner failed unexpectedly');
  return result.plan;
}

function serializePlan(plan: MigrationPlan): MigrationPlan {
  const serialized = JSON.parse(serializeMongoOps(plan.operations as AnyMongoMigrationOperation[]));
  return {
    targetId: plan.targetId,
    operations: serialized,
    origin: plan.origin ?? null,
    destination: plan.destination,
  };
}

function makeRunner() {
  return new MongoMigrationRunner(
    new MongoControlAdapterImpl().createRunnerDependencies(new MongoControlDriver(db, client)),
  );
}

async function applyPolymorphicMigration() {
  const contract = makeContractFromPsl();
  const plan = serializePlan(planForContract(contract));
  const runner = makeRunner();
  const result = await runner.execute({
    plan,
    migrationEdges: [
      buildFabricatedMigrationEdge({
        currentSignatureStorageHash: plan.origin?.storageHash,
        destinationStorageHash: plan.destination.storageHash,
        operationCount: plan.operations.length,
      }),
    ],
    destinationContract: contract,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    frameworkComponents: [],
  });
  return { contract, result };
}

describe('MongoMigrationRunner polymorphism (integration)', () => {
  it('plans + applies a polymorphic PSL contract and produces correctly-scoped partial indexes on the live DB', async () => {
    const { result } = await applyPolymorphicMigration();
    expect(result.ok).toBe(true);

    const liveIndexes = await db.collection('tasks').listIndexes().toArray();

    const titleIdx = liveIndexes.find((idx) => idx['key']?.['title'] === 1);
    expect(titleIdx).toBeDefined();
    expect(titleIdx?.['partialFilterExpression']).toBeUndefined();

    const severityIdx = liveIndexes.find((idx) => idx['key']?.['severity'] === 1);
    expect(severityIdx).toBeDefined();
    expect(severityIdx?.['unique']).toBe(true);
    expect(severityIdx?.['partialFilterExpression']).toEqual({ type: 'bug' });

    const priorityIdx = liveIndexes.find((idx) => idx['key']?.['priority'] === 1);
    expect(priorityIdx).toBeDefined();
    expect(priorityIdx?.['unique']).toBe(true);
    expect(priorityIdx?.['partialFilterExpression']).toEqual({ type: 'feature' });
  });

  it('enforces the partial unique index per variant', async () => {
    const { result } = await applyPolymorphicMigration();
    expect(result.ok).toBe(true);

    const tasks = db.collection('tasks');

    await tasks.insertOne({ title: 'login broken', type: 'bug', severity: 'critical' });
    await tasks.insertOne({ title: 'add dark mode', type: 'feature', priority: 'p1' });

    let duplicateBugError: unknown;
    try {
      await tasks.insertOne({ title: 'logout broken', type: 'bug', severity: 'critical' });
    } catch (err) {
      duplicateBugError = err;
    }
    expect(duplicateBugError).toBeInstanceOf(MongoServerError);
    expect((duplicateBugError as MongoServerError).code).toBe(11000);

    await tasks.insertOne({
      title: 'feature with same string as bug severity',
      type: 'feature',
      priority: 'critical',
    });

    let duplicateFeatureError: unknown;
    try {
      await tasks.insertOne({
        title: 'another feature',
        type: 'feature',
        priority: 'p1',
      });
    } catch (err) {
      duplicateFeatureError = err;
    }
    expect(duplicateFeatureError).toBeInstanceOf(MongoServerError);
    expect((duplicateFeatureError as MongoServerError).code).toBe(11000);
  });

  it('round-trips through introspection: verifyMongoSchema reports zero issues against the live DB', async () => {
    const { contract, result } = await applyPolymorphicMigration();
    expect(result.ok).toBe(true);

    const liveSchema = await introspectSchema(db);
    const verify = verifyMongoSchema({
      contract,
      schema: liveSchema,
      strict: true,
      frameworkComponents: [],
    });

    expect(verify.ok).toBe(true);
    expect(verify.schema.issues).toEqual([]);
  });
});
