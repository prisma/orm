import type {
  MigrationOperationPolicy,
  OpFactoryCall,
} from '@internal/framework-components/control';
import {
  MongoCollection,
  type MongoCollectionOptions,
  type MongoCollectionOptionsInput,
  type MongoContract,
  type MongoIndex,
  type MongoIndexInput,
  type MongoValidator,
  type MongoValidatorInput,
} from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaIndex,
  MongoSchemaIR,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import {
  collMod,
  createCollection,
  createIndex,
  dropCollection,
  dropIndex,
} from '../src/core/migrations/migration-factories';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';
import {
  CollModCall,
  CreateCollectionCall,
  CreateIndexCall,
  DropCollectionCall,
  DropIndexCall,
} from '../src/core/migrations/op-factory-call';
import { renderOps } from '../src/core/migrations/render-ops';

const ALL_CLASSES_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

type MongoCollectionData = {
  readonly indexes?: readonly (MongoIndex | MongoIndexInput)[];
  readonly validator?: MongoValidator | MongoValidatorInput;
  readonly options?: MongoCollectionOptions | MongoCollectionOptionsInput;
};

function makeStorageCollection(data: MongoCollectionData): MongoCollection {
  return new MongoCollection(data);
}

function makeContract(collections: Record<string, MongoCollectionData>): MongoContract {
  const builtCollections: Record<string, MongoCollection> = {};
  for (const [name, data] of Object.entries(collections)) {
    builtCollections[name] = makeStorageCollection(data);
  }
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'test-profile',
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    roots: {},
    models: {},
    storage: {
      storageHash: 'test-storage',
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: { collection: builtCollections },
        },
      },
    },
  } as unknown as MongoContract;
}

function emptyIR(): MongoSchemaIR {
  return new MongoSchemaIR([], { fromDatabase: false });
}

describe('renderOps', () => {
  it("lowers a call that is not one of the target's through its own toOp(), keeping a MongoDB operation", async () => {
    const operation = {
      id: 'widget',
      label: 'Create widget',
      operationClass: 'additive',
      precheck: [],
      execute: [],
      postcheck: [],
    } as const;
    const foreign: OpFactoryCall = {
      factoryName: 'createWidget',
      operationClass: 'additive',
      label: 'Create widget',
      renderTypeScript: () => 'createWidget()',
      importRequirements: () => [],
      toOp: () => operation,
    };
    expect(await Promise.all(renderOps([foreign]))).toEqual([operation]);
  });

  it("refuses a call that is not one of the target's when its operation is not a MongoDB one", () => {
    const foreign: OpFactoryCall = {
      factoryName: 'createWidget',
      operationClass: 'additive',
      label: 'Create widget',
      renderTypeScript: () => 'createWidget()',
      importRequirements: () => [],
      toOp: () => ({ id: 'widget', label: 'Create widget', operationClass: 'additive' }),
    };
    expect(() => renderOps([foreign])).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message:
          'The call "createWidget" lowered to the operation "widget", which is not a MongoDB operation.',
      }),
    );
  });

  describe('individual call rendering', () => {
    it('renders createIndex call', () => {
      const keys = [{ field: 'email', direction: 1 as const }];
      const call = new CreateIndexCall('users', keys, { name: 'email_1', unique: true });

      const ops = renderOps([call]);

      expect(ops).toHaveLength(1);
      expect(ops[0]).toEqual(createIndex('users', keys, { name: 'email_1', unique: true }));
    });

    it('renders dropIndex call', () => {
      const keys = [{ field: 'email', direction: 1 as const }];
      const call = new DropIndexCall('users', keys, { name: 'User_email_key', unique: true });

      const ops = renderOps([call]);

      expect(ops).toHaveLength(1);
      expect(ops[0]).toEqual(dropIndex('users', keys, { name: 'User_email_key', unique: true }));
    });

    it('renders createCollection call', () => {
      const call = new CreateCollectionCall('users', {
        validator: { $jsonSchema: { required: ['email'] } },
        validationLevel: 'strict',
      });

      const ops = renderOps([call]);

      expect(ops).toHaveLength(1);
      expect(ops[0]).toEqual(
        createCollection('users', {
          validator: { $jsonSchema: { required: ['email'] } },
          validationLevel: 'strict',
        }),
      );
    });

    it('renders dropCollection call', () => {
      const call = new DropCollectionCall('users');

      const ops = renderOps([call]);

      expect(ops).toHaveLength(1);
      expect(ops[0]).toEqual(dropCollection('users'));
    });

    it('renders collMod call with meta', () => {
      const call = new CollModCall(
        'users',
        {
          validator: { $jsonSchema: { required: ['email'] } },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.users.add',
          label: 'Add validator on users',
          operationClass: 'destructive',
        },
      );

      const ops = renderOps([call]);

      expect(ops).toHaveLength(1);
      expect(ops[0]).toEqual(
        collMod(
          'users',
          {
            validator: { $jsonSchema: { required: ['email'] } },
            validationLevel: 'strict',
            validationAction: 'error',
          },
          {
            id: 'validator.users.add',
            label: 'Add validator on users',
            operationClass: 'destructive',
          },
        ),
      );
    });
  });

  describe('round-trip equivalence with planner', () => {
    const planner = new MongoMigrationPlanner();

    it('produces identical JSON for index creation scenario', () => {
      const contract = makeContract({
        users: { indexes: [{ name: 'email_1', keys: [{ field: 'email', direction: 1 }] }] },
      });
      const schema = emptyIR();

      const planResult = planner.plan({
        spaceId: 'app',
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents: [],
        snapshotsImportPath: '../../snapshots',
      });
      const callsResult = planner.planCalls({
        fromContract: null,
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        frameworkComponents: [],
      });

      expect(planResult.kind).toBe('success');
      expect(callsResult.kind).toBe('success');
      if (planResult.kind !== 'success' || callsResult.kind !== 'success')
        throw new Error('Expected success');

      const rendered = renderOps(callsResult.calls);
      expect(JSON.stringify(rendered)).toBe(JSON.stringify(planResult.plan.operations));
    });

    it('produces identical JSON for index drop scenario', () => {
      const contract = makeContract({ users: {} });
      const schema = new MongoSchemaIR(
        [
          new MongoSchemaCollection({
            name: 'users',
            indexes: [
              new MongoSchemaIndex({ name: 'email_1', keys: [{ field: 'email', direction: 1 }] }),
            ],
          }),
        ],
        { fromDatabase: false },
      );

      const planResult = planner.plan({
        spaceId: 'app',
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents: [],
        snapshotsImportPath: '../../snapshots',
      });
      const callsResult = planner.planCalls({
        fromContract: null,
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        frameworkComponents: [],
      });

      expect(planResult.kind).toBe('success');
      expect(callsResult.kind).toBe('success');
      if (planResult.kind !== 'success' || callsResult.kind !== 'success')
        throw new Error('Expected success');

      const rendered = renderOps(callsResult.calls);
      expect(JSON.stringify(rendered)).toBe(JSON.stringify(planResult.plan.operations));
    });

    it('produces identical JSON for collection create with validator', () => {
      const contract = makeContract({
        users: {
          indexes: [{ name: 'email_1', keys: [{ field: 'email', direction: 1 }], unique: true }],
          validator: {
            jsonSchema: { required: ['email'] },
            validationLevel: 'strict',
            validationAction: 'error',
          },
        },
      });
      const schema = emptyIR();

      const planResult = planner.plan({
        spaceId: 'app',
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents: [],
        snapshotsImportPath: '../../snapshots',
      });
      const callsResult = planner.planCalls({
        fromContract: null,
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        frameworkComponents: [],
      });

      expect(planResult.kind).toBe('success');
      expect(callsResult.kind).toBe('success');
      if (planResult.kind !== 'success' || callsResult.kind !== 'success')
        throw new Error('Expected success');

      const rendered = renderOps(callsResult.calls);
      expect(JSON.stringify(rendered)).toBe(JSON.stringify(planResult.plan.operations));
    });

    it('produces identical JSON for collection drop scenario', () => {
      const contract = makeContract({});
      const schema = new MongoSchemaIR(
        [
          new MongoSchemaCollection({
            name: 'users',
            indexes: [
              new MongoSchemaIndex({ name: 'email_1', keys: [{ field: 'email', direction: 1 }] }),
            ],
          }),
        ],
        { fromDatabase: false },
      );

      const planResult = planner.plan({
        spaceId: 'app',
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents: [],
        snapshotsImportPath: '../../snapshots',
      });
      const callsResult = planner.planCalls({
        fromContract: null,
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        frameworkComponents: [],
      });

      expect(planResult.kind).toBe('success');
      expect(callsResult.kind).toBe('success');
      if (planResult.kind !== 'success' || callsResult.kind !== 'success')
        throw new Error('Expected success');

      const rendered = renderOps(callsResult.calls);
      expect(JSON.stringify(rendered)).toBe(JSON.stringify(planResult.plan.operations));
    });

    it('produces identical JSON for validator update scenario', () => {
      const contract = makeContract({
        users: {
          validator: {
            jsonSchema: { required: ['email', 'name'] },
            validationLevel: 'strict',
            validationAction: 'error',
          },
        },
      });
      const schema = new MongoSchemaIR(
        [
          new MongoSchemaCollection({
            name: 'users',
            indexes: [],
            validator: new MongoSchemaValidator({
              jsonSchema: { required: ['email'] },
              validationLevel: 'moderate',
              validationAction: 'warn',
            }),
          }),
        ],
        { fromDatabase: false },
      );

      const planResult = planner.plan({
        spaceId: 'app',
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents: [],
        snapshotsImportPath: '../../snapshots',
      });
      const callsResult = planner.planCalls({
        fromContract: null,
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        frameworkComponents: [],
      });

      expect(planResult.kind).toBe('success');
      expect(callsResult.kind).toBe('success');
      if (planResult.kind !== 'success' || callsResult.kind !== 'success')
        throw new Error('Expected success');

      const rendered = renderOps(callsResult.calls);
      expect(JSON.stringify(rendered)).toBe(JSON.stringify(planResult.plan.operations));
    });

    it('produces identical JSON for complex multi-collection scenario', () => {
      const contract = makeContract({
        orders: {
          indexes: [
            { name: 'customerId_1', keys: [{ field: 'customerId', direction: 1 }] },
            { name: 'createdAt_-1', keys: [{ field: 'createdAt', direction: -1 }] },
          ],
          options: { changeStreamPreAndPostImages: { enabled: true } },
        },
        products: {
          indexes: [{ name: 'sku_1', keys: [{ field: 'sku', direction: 1 }], unique: true }],
          validator: {
            jsonSchema: { required: ['name', 'price'] },
            validationLevel: 'strict',
            validationAction: 'error',
          },
        },
      });
      const schema = new MongoSchemaIR(
        [
          new MongoSchemaCollection({
            name: 'orders',
            indexes: [
              new MongoSchemaIndex({
                name: 'customerId_1',
                keys: [{ field: 'customerId', direction: 1 }],
              }),
              new MongoSchemaIndex({ name: 'status_1', keys: [{ field: 'status', direction: 1 }] }),
            ],
          }),
          new MongoSchemaCollection({
            name: 'legacy',
            indexes: [],
          }),
        ],
        { fromDatabase: false },
      );

      const planResult = planner.plan({
        spaceId: 'app',
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents: [],
        snapshotsImportPath: '../../snapshots',
      });
      const callsResult = planner.planCalls({
        fromContract: null,
        contract,
        schema,
        policy: ALL_CLASSES_POLICY,
        frameworkComponents: [],
      });

      expect(planResult.kind).toBe('success');
      expect(callsResult.kind).toBe('success');
      if (planResult.kind !== 'success' || callsResult.kind !== 'success')
        throw new Error('Expected success');

      const rendered = renderOps(callsResult.calls);
      expect(JSON.stringify(rendered)).toBe(JSON.stringify(planResult.plan.operations));
    });
  });
});
