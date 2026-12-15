import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import type { JsonValue } from '@internal/contract/types';
import mongoControlDriver from '@internal/driver-mongo/control';
import { contractToMongoSchemaIR } from '@internal/family-mongo/control';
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
import { planOriginOf } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { MongoContract } from '@internal/mongo-contract';
import {
  describeUnsupportedMongoAttribute,
  interpretPslDocumentToMongoContract,
  mongoAttributeSpecs,
} from '@internal/mongo-contract-psl';
import { mongoContextInput } from '@internal/mongo-contract-psl/test';
import type { MongoMigrationPlanOperation } from '@internal/mongo-query-ast/control';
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
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildFabricatedMigrationEdges } from './fabricated-migration-edges';
import { createPrismaCollections } from './prisma-collections';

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

const ALL_POLICY = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'] as const,
};

const bsonTypesByCodecId: Record<string, string> = {
  'mongo/string@1': 'string',
  'mongo/int32@1': 'int',
  'mongo/bool@1': 'bool',
  'mongo/date@1': 'date',
  'mongo/objectId@1': 'objectId',
  'mongo/double@1': 'double',
};

const mongoCodecLookup: CodecLookupWithDescriptors = {
  get(id: string) {
    return bsonTypesByCodecId[id] ? identityCodec(id) : undefined;
  },
  descriptorFor: (id: string) => (bsonTypesByCodecId[id] ? mongoDescriptorById(id) : undefined),
  renderOutputTypeFor: () => undefined,
};

function pslToContract(schema: string): MongoContract {
  const scalarCodecIds = new Map([
    ['String', 'mongo/string@1'],
    ['Int32', 'mongo/int32@1'],
    ['Bool', 'mongo/bool@1'],
    ['DateTime', 'mongo/date@1'],
    ['ObjectId', 'mongo/objectId@1'],
    ['Double', 'mongo/double@1'],
  ]);
  const scalarTypeConstructors: Record<string, AuthoringTypeConstructorDescriptor> =
    Object.fromEntries(
      [...scalarCodecIds].map(([name, codecId]) => [
        name,
        { kind: 'typeConstructor' as const, output: { codecId } },
      ]),
    );
  const bound = bindPslSchema(schema, {
    sourceId: 'mongo-migration-schema.prisma',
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
    throw new Error(`PSL interpretation failed: ${JSON.stringify(result)}`);
  }
  return result.value as MongoContract;
}

async function planAndApply(
  replSetUri: string,
  origin: MongoContract | null,
  destination: MongoContract,
): Promise<void> {
  const planner = new MongoMigrationPlanner();
  const schema = contractToMongoSchemaIR(origin);
  const result = planner.plan({
    spaceId: 'app',
    contract: destination,
    schema,
    policy: ALL_POLICY,
    fromContract: origin,
    origin: planOriginOf(origin),
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') {
    throw new Error(`Plan failed: ${JSON.stringify(result)}`);
  }
  const ops = result.plan.operations as readonly MongoMigrationPlanOperation[];
  if (ops.length === 0) return;

  const serialized = JSON.parse(serializeMongoOps(ops));
  const controlDriver = await mongoControlDriver.create(replSetUri);
  try {
    const runner = new MongoMigrationRunner(
      new MongoControlAdapterImpl().createRunnerDependencies(controlDriver),
    );
    const plan = {
      targetId: 'mongo',
      ...(origin ? { origin: { storageHash: origin.storage.storageHash } } : {}),
      destination: { storageHash: destination.storage.storageHash },
      operations: serialized,
    };
    const runResult = await runner.execute({
      plan,
      migrationEdges: buildFabricatedMigrationEdges(plan),
      destinationContract: destination,
      policy: ALL_POLICY,
      frameworkComponents: [],
    });
    if (!runResult.ok) {
      throw new Error(`Apply failed: ${JSON.stringify(runResult)}`);
    }
  } finally {
    await controlDriver.close();
  }
}

describe('PSL authoring → migration E2E', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;
  const dbName = 'psl_authoring_e2e_test';
  let replSetUri: string;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db(dbName);
    replSetUri = replSet.getUri(dbName);
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await db.dropDatabase();
    await createPrismaCollections(db);
  });

  afterAll(async () => {
    try {
      await client?.close();
      await replSet?.stop();
    } catch {
      // ignore
    }
  }, timeouts.spinUpMongoMemoryServer);

  it('PSL with @@index produces indexes on MongoDB', async () => {
    const contract = pslToContract(`
      model User {
        id    ObjectId @id @map("_id")
        email String
        name  String
        @@index([email])
        @@unique([name])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('User').listIndexes().toArray();
    const emailIdx = indexes.find((idx) => idx['key']?.['email'] === 1);
    expect(emailIdx).toBeDefined();

    const nameIdx = indexes.find((idx) => idx['key']?.['name'] === 1);
    expect(nameIdx).toBeDefined();
    expect(nameIdx!['unique']).toBe(true);
  });

  it('PSL with @unique on field produces single-field unique index', async () => {
    const contract = pslToContract(`
      model User {
        id    ObjectId @id @map("_id")
        email String   @unique
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('User').listIndexes().toArray();
    const emailIdx = indexes.find((idx) => idx['key']?.['email'] === 1);
    expect(emailIdx).toBeDefined();
    expect(emailIdx!['unique']).toBe(true);
  });

  it('PSL with @unique and @@index on one field creates one unique index', async () => {
    const contract = pslToContract(`
      model User {
        id    ObjectId @id @map("_id")
        email String   @unique
        @@index([email])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('User').listIndexes().toArray();
    expect(indexes.map(({ key, unique }) => ({ key, unique }))).toEqual([
      { key: { _id: 1 }, unique: undefined },
      { key: { email: 1 }, unique: true },
    ]);
  });

  it('PSL with model fields produces $jsonSchema validator on MongoDB', async () => {
    const contract = pslToContract(`
      model User {
        id    ObjectId @id @map("_id")
        name  String
        age   Int32
        bio   String?
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const colls = await db.listCollections({ name: 'User' }).toArray();
    expect(colls).toHaveLength(1);
    const options = (colls[0] as Record<string, unknown>)['options'] as
      | Record<string, unknown>
      | undefined;
    expect(options?.['validator']).toBeDefined();
    const validator = options!['validator'] as Record<string, unknown>;
    const schema = validator['$jsonSchema'] as Record<string, unknown>;
    expect(schema['bsonType']).toBe('object');

    const props = schema['properties'] as Record<string, Record<string, unknown>>;
    expect(props['name']?.['bsonType']).toBe('string');
    expect(props['age']?.['bsonType']).toBe('int');
    expect(props['bio']?.['bsonType']).toEqual(['null', 'string']);
  });

  it('PSL with @@index + model fields produces both indexes and validator', async () => {
    const contract = pslToContract(`
      model Post {
        id        ObjectId @id @map("_id")
        title     String
        createdAt DateTime
        @@index([createdAt])
      }
    `);

    const ns = contract.storage.namespaces[UNBOUND_NAMESPACE_ID];
    const postColl = ns ? ns.entries.collection?.['Post'] : undefined;
    expect(postColl?.indexes).toBeDefined();
    expect(postColl?.validator).toBeDefined();

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Post').listIndexes().toArray();
    const createdAtIdx = indexes.find((idx) => idx['key']?.['createdAt'] === 1);
    expect(createdAtIdx).toBeDefined();

    const colls = await db.listCollections({ name: 'Post' }).toArray();
    const options = (colls[0] as Record<string, unknown>)['options'] as
      | Record<string, unknown>
      | undefined;
    expect(options?.['validator']).toBeDefined();
  });

  it('PSL with @map respects mapped names in indexes and validators', async () => {
    const contract = pslToContract(`
      model User {
        id        ObjectId @id @map("_id")
        firstName String   @map("first_name")
        @@index([firstName])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('User').listIndexes().toArray();
    const idx = indexes.find((i) => i['key']?.['first_name'] === 1);
    expect(idx).toBeDefined();

    const colls = await db.listCollections({ name: 'User' }).toArray();
    const mapUserInfo = colls[0] as Record<string, unknown>;
    const mapUserOpts = mapUserInfo['options'] as Record<string, unknown> | undefined;
    const validator = mapUserOpts?.['validator'] as Record<string, unknown> | undefined;
    const schema = validator!['$jsonSchema'] as Record<string, unknown>;
    const props = schema['properties'] as Record<string, unknown>;
    expect(props['first_name']).toBeDefined();
    expect(props['firstName']).toBeUndefined();
  });

  it('PSL with wildcard() produces wildcard index on MongoDB', async () => {
    const contract = pslToContract(`
      model Events {
        id       ObjectId @id @map("_id")
        metadata String
        @@index([wildcard()])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Events').listIndexes().toArray();
    const wildcardIdx = indexes.find((idx) => idx['key']?.['$**'] === 1);
    expect(wildcardIdx).toBeDefined();
  });

  it('PSL with scoped wildcard() produces scoped wildcard index', async () => {
    const contract = pslToContract(`
      model Events {
        id       ObjectId @id @map("_id")
        metadata String
        @@index([wildcard(metadata)])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Events').listIndexes().toArray();
    const wildcardIdx = indexes.find((idx) => idx['key']?.['metadata.$**'] === 1);
    expect(wildcardIdx).toBeDefined();
  });

  it('PSL with sort(field, Desc) produces mixed-direction compound index', async () => {
    const contract = pslToContract(`
      model Events {
        id        ObjectId @id @map("_id")
        status    String
        createdAt DateTime
        @@index([status, sort(createdAt, Desc)])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Events').listIndexes().toArray();
    const compoundIdx = indexes.find(
      (idx) => idx['key']?.['status'] === 1 && idx['key']?.['createdAt'] === -1,
    );
    expect(compoundIdx).toBeDefined();
  });

  it('PSL with filter produces partial filter expression index', async () => {
    const contract = pslToContract(`
      model Events {
        id     ObjectId @id @map("_id")
        status String
        @@index([status], filter: "{\\"status\\": \\"active\\"}")
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Events').listIndexes().toArray();
    const partialIdx = indexes.find(
      (idx) => idx['key']?.['status'] === 1 && idx['partialFilterExpression'],
    );
    expect(partialIdx).toBeDefined();
    expect(partialIdx!['partialFilterExpression']).toEqual({ status: 'active' });
  });

  it('PSL with collation produces collated index', async () => {
    const contract = pslToContract(`
      model User {
        id    ObjectId @id @map("_id")
        email String
        @@index([email], collationLocale: "en", collationStrength: 2)
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('User').listIndexes().toArray();
    const collatedIdx = indexes.find((idx) => idx['key']?.['email'] === 1 && idx['collation']);
    expect(collatedIdx).toBeDefined();
    expect(collatedIdx!['collation']?.['locale']).toBe('en');
    expect(collatedIdx!['collation']?.['strength']).toBe(2);
  });

  it('PSL with wildcard + include produces wildcardProjection', async () => {
    const contract = pslToContract(`
      model Events {
        id       ObjectId @id @map("_id")
        metadata String
        tags     String
        @@index([wildcard()], include: ["metadata", "tags"])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Events').listIndexes().toArray();
    const wcIdx = indexes.find((idx) => idx['key']?.['$**'] === 1);
    expect(wcIdx).toBeDefined();
    expect(wcIdx!['wildcardProjection']).toEqual({ metadata: 1, tags: 1 });
  });

  it('PSL with wildcard + exclude produces wildcardProjection', async () => {
    const contract = pslToContract(`
      model Events {
        id       ObjectId @id @map("_id")
        internal String
        @@index([wildcard()], exclude: ["internal"])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Events').listIndexes().toArray();
    const wcIdx = indexes.find((idx) => idx['key']?.['$**'] === 1);
    expect(wcIdx).toBeDefined();
    expect(wcIdx!['wildcardProjection']).toEqual({ internal: 0 });
  });

  it('PSL with @@textIndex produces text index on MongoDB', async () => {
    const contract = pslToContract(`
      model Article {
        id    ObjectId @id @map("_id")
        title String
        body  String
        @@textIndex([title, body])
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Article').listIndexes().toArray();
    const textIdx = indexes.find((idx) => idx['key']?.['_fts'] === 'text');
    expect(textIdx).toBeDefined();
    expect(textIdx!['weights']?.['title']).toBeDefined();
    expect(textIdx!['weights']?.['body']).toBeDefined();
  });

  it('PSL with @@textIndex + weights produces weighted text index', async () => {
    const contract = pslToContract(`
      model Article {
        id    ObjectId @id @map("_id")
        title String
        body  String
        @@textIndex([title, body], weights: { title: 10, body: 5 }, language: "english")
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Article').listIndexes().toArray();
    const textIdx = indexes.find((idx) => idx['key']?.['_fts'] === 'text');
    expect(textIdx).toBeDefined();
    expect(textIdx!['weights']?.['title']).toBe(10);
    expect(textIdx!['weights']?.['body']).toBe(5);
    expect(textIdx!['default_language']).toBe('english');
  });

  it('PSL with type: "hashed" produces hashed index', async () => {
    const contract = pslToContract(`
      model Events {
        id       ObjectId @id @map("_id")
        tenantId String
        @@index([tenantId], type: "hashed")
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Events').listIndexes().toArray();
    const hashedIdx = indexes.find((idx) => idx['key']?.['tenantId'] === 'hashed');
    expect(hashedIdx).toBeDefined();
  });

  it('PSL with type: "2dsphere" produces 2dsphere index', async () => {
    const contract = pslToContract(`
      model Places {
        id       ObjectId @id @map("_id")
        location String
        @@index([location], type: "2dsphere")
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const indexes = await db.collection('Places').listIndexes().toArray();
    const geoIdx = indexes.find((idx) => idx['key']?.['location'] === '2dsphere');
    expect(geoIdx).toBeDefined();
  });

  it('PSL with value objects produces nested $jsonSchema', async () => {
    const contract = pslToContract(`
      type Address {
        street String
        city   String
      }

      model User {
        id      ObjectId @id @map("_id")
        address Address
      }
    `);

    await planAndApply(replSetUri, null, contract);

    const colls = await db.listCollections({ name: 'User' }).toArray();
    const voUserInfo = colls[0] as Record<string, unknown>;
    const voUserOpts = voUserInfo['options'] as Record<string, unknown> | undefined;
    const validator = voUserOpts?.['validator'] as Record<string, unknown> | undefined;
    const schema = validator!['$jsonSchema'] as Record<string, unknown>;
    const props = schema['properties'] as Record<string, Record<string, unknown>>;
    expect(props['address']?.['bsonType']).toBe('object');
    const addressProps = props['address']?.['properties'] as Record<string, unknown>;
    expect(addressProps['street']).toBeDefined();
    expect(addressProps['city']).toBeDefined();
  });
});
