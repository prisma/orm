import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';

const validator = {
  jsonSchema: { bsonType: 'object', properties: { at: { bsonType: 'date' } } },
  validationLevel: 'strict',
  validationAction: 'error',
} as const;
const timeseries = { timeField: 'at' };

function contractWith(readings: MongoCollection): MongoContract {
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'test-profile',
    capabilities: {},
    extensions: {},
    meta: {},
    roots: {},
    storage: {
      storageHash: 'test-storage',
      namespaces: {
        __unbound__: {
          id: '__unbound__',
          kind: 'mongo-namespace',
          entries: { collection: { readings } },
        },
      },
    },
  } as unknown as MongoContract;
}

function conflictsOf(contract: MongoContract, schema: MongoSchemaIR) {
  const result = new MongoMigrationPlanner().plan({
    contract,
    schema,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
  return result.kind === 'failure' ? result.conflicts : [];
}

const refusal = {
  kind: 'timeSeriesValidator',
  summary: 'Collection readings is a time-series collection, so it cannot have a validator',
  why: 'MongoDB refuses a validator on a time-series collection, when it creates the collection and in a later collMod. Remove the validator from collection readings in the contract, or remove its timeseries option. A contract built from models gives a time-series collection no validator.',
};

describe('a contract that gives a time-series collection a validator', () => {
  it('is refused when the plan creates the collection', () => {
    const contract = contractWith(new MongoCollection({ options: { timeseries }, validator }));

    expect(conflictsOf(contract, new MongoSchemaIR([], { fromDatabase: true }))).toEqual([refusal]);
  });

  it('is refused when the time-series collection exists without one', () => {
    const contract = contractWith(new MongoCollection({ options: { timeseries }, validator }));
    const schema = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'readings',
          options: new MongoSchemaCollectionOptions({ timeseries }),
        }),
      ],
      { fromDatabase: true },
    );

    expect(conflictsOf(contract, schema)).toEqual([refusal]);
  });
});
