import type { MigrationOperationPolicy } from '@internal/framework-components/control';
import {
  MongoCollection,
  type MongoCollectionOptionsInput,
  type MongoContract,
} from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';

function contractWith(options?: MongoCollectionOptionsInput): MongoContract {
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
          entries: {
            collection: { events: new MongoCollection(options === undefined ? {} : { options }) },
          },
        },
      },
    },
  } as unknown as MongoContract;
}

function conflictsOf(
  contract: MongoContract,
  schema: MongoSchemaIR,
  policy: MigrationOperationPolicy,
) {
  const result = new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract,
    schema,
    policy,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'failure') throw new Error('expected the plan to fail');
  return result.conflicts.map((conflict) => ({
    kind: conflict.kind,
    refusedOperationClass: conflict.refusedOperationClass,
  }));
}

describe('a Mongo planner conflict', () => {
  it('is a policy violation, naming the refused class, when the policy leaves out an operation', () => {
    const live = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'events',
          indexes: [
            new MongoSchemaIndex({ name: 'email_1', keys: [{ field: 'email', direction: 1 }] }),
          ],
        }),
      ],
      { fromDatabase: false },
    );

    expect(
      conflictsOf(contractWith(), live, { allowedOperationClasses: ['additive', 'destructive'] }),
    ).toEqual([{ kind: 'MIGRATION.POLICY_VIOLATION', refusedOperationClass: 'widening' }]);
  });

  it('names the destructive class when the policy leaves out only that one', () => {
    const live = new MongoSchemaIR([new MongoSchemaCollection({ name: 'orphans' })], {
      fromDatabase: false,
    });

    expect(
      conflictsOf(contractWith(), live, { allowedOperationClasses: ['additive', 'widening'] }),
    ).toEqual([{ kind: 'MIGRATION.POLICY_VIOLATION', refusedOperationClass: 'destructive' }]);
  });

  it('is a change the plan cannot make, naming no class, when MongoDB cannot change a collection option', () => {
    const live = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'events',
          options: new MongoSchemaCollectionOptions({ capped: { size: 1048576 } }),
        }),
      ],
      { fromDatabase: false },
    );

    expect(
      conflictsOf(contractWith({ capped: { size: 2097152 } }), live, {
        allowedOperationClasses: ['additive', 'widening', 'destructive'],
      }),
    ).toEqual([{ kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED', refusedOperationClass: undefined }]);
  });
});
