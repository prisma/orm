import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { canonicalizeSchemasForVerification } from '../src/core/schema-verify/canonicalize-introspection';

const metaIndex = new MongoSchemaIndex({
  name: 'sensor_1_at_1',
  keys: [
    { field: 'sensor', direction: 1 },
    { field: 'at', direction: 1 },
  ],
});

function readings(
  timeseries: { readonly timeField: string; readonly metaField?: string },
  indexes: readonly MongoSchemaIndex[],
): MongoSchemaIR {
  return new MongoSchemaIR(
    [
      new MongoSchemaCollection({
        name: 'readings',
        indexes,
        options: new MongoSchemaCollectionOptions({ timeseries }),
      }),
    ],
    { fromDatabase: false },
  );
}

const liveIndexesOf = (live: MongoSchemaIR, expected: MongoSchemaIR) =>
  canonicalizeSchemasForVerification(live, expected).live.collection('readings')?.indexes;

describe('the index MongoDB creates for the metaField of a time-series collection', () => {
  const withMeta = { timeField: 'at', metaField: 'sensor' };

  it('is part of the collection when the contract does not declare it', () => {
    expect(liveIndexesOf(readings(withMeta, [metaIndex]), readings(withMeta, []))).toEqual([]);
  });

  it('is compared when the contract declares it', () => {
    expect(liveIndexesOf(readings(withMeta, [metaIndex]), readings(withMeta, [metaIndex]))).toEqual(
      [metaIndex],
    );
  });

  it('is an index like any other on a collection without a metaField', () => {
    expect(
      liveIndexesOf(readings({ timeField: 'at' }, [metaIndex]), readings({ timeField: 'at' }, [])),
    ).toEqual([metaIndex]);
  });
});
