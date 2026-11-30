import { computeStorageHash } from '@internal/contract/hashing';
import { contractToMongoSchemaIR } from '@internal/family-mongo/control';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';
import { MongoTargetContractSerializer } from '../src/core/mongo-target-contract-serializer';
import emittedBeforeTimeSeriesFix from './fixtures/time-series-validator/contract.json';

/** A contract emitted for a time-series model before a time-series collection got no validator, loaded as a stored contract.json is. */
const serializer = new MongoTargetContractSerializer();
const contract = serializer.deserializeContract(emittedBeforeTimeSeriesFix);
const { validator: _validator, ...readingsWithoutValidator } =
  emittedBeforeTimeSeriesFix.storage.namespaces.__unbound__.entries.collection.readings;
/** The same contract as this version emits it: the time-series collection has no validator. */
const emittedNow = serializer.deserializeContract({
  ...emittedBeforeTimeSeriesFix,
  storage: {
    ...emittedBeforeTimeSeriesFix.storage,
    namespaces: {
      __unbound__: {
        ...emittedBeforeTimeSeriesFix.storage.namespaces.__unbound__,
        entries: { collection: { readings: readingsWithoutValidator } },
      },
    },
  },
});
const timeseries = { timeField: 'at', granularity: 'hours' } as const;

function planOf(destination: typeof contract, schema: MongoSchemaIR) {
  return new MongoMigrationPlanner().plan({
    contract: destination,
    schema,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
}

function conflictsOf(schema: MongoSchemaIR) {
  const result = planOf(contract, schema);
  return result.kind === 'failure' ? result.conflicts : [];
}

const refusal = {
  kind: 'timeSeriesValidator',
  summary: 'Collection readings is a time-series collection, so it cannot have a validator',
  why: 'MongoDB refuses a validator on a time-series collection, when it creates the collection and in a later collMod. If the contract was emitted from models, run `contract emit` again: a contract built from models gives a time-series collection no validator. If it was written by hand, remove the validator from collection readings, or remove its timeseries option.',
};

describe('a contract emitted before a time-series collection got no validator', () => {
  it('is refused when the plan creates the collection', () => {
    expect(conflictsOf(new MongoSchemaIR([], { fromDatabase: true }))).toEqual([refusal]);
  });

  it('is refused when the time-series collection exists without one', () => {
    const schema = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'readings',
          options: new MongoSchemaCollectionOptions({ timeseries }),
        }),
      ],
      { fromDatabase: true },
    );

    expect(conflictsOf(schema)).toEqual([refusal]);
  });

  it('records the storage hash its storage gives', () => {
    const { storageHash, ...storage } = emittedBeforeTimeSeriesFix.storage;

    expect(computeStorageHash({ storage, normalizeStorage: serializer.normalizeStorage })).toBe(
      storageHash,
    );
  });

  it('as the origin of a plan to the contract this version emits, plans no validator change', () => {
    const result = planOf(emittedNow, contractToMongoSchemaIR(contract));

    expect(result.kind === 'success' ? result.plan.operations : result.conflicts).toEqual([]);
  });
});
