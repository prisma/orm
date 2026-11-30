import { describe, expect, it } from 'vitest';
import {
  contract,
  type FieldTypeSpec,
  plan,
  planned,
  schemaCollection,
} from './mongo-statement-fixtures';

const OBJECT_ID: FieldTypeSpec = { codecId: 'mongo/objectId@1' };
const DATE: FieldTypeSpec = { codecId: 'mongo/date@1' };
const INT: FieldTypeSpec = { codecId: 'mongo/int32@1' };
const DOUBLE: FieldTypeSpec = { codecId: 'mongo/double@1' };

const readings = (seed: string, fields: Readonly<Record<string, FieldTypeSpec>>) =>
  contract(
    seed,
    {
      Reading: {
        collection: 'readings',
        fields: ['_id', 'at', ...Object.keys(fields)],
        types: { _id: OBJECT_ID, at: DATE, ...fields },
      },
    },
    { readings: { timeField: 'at' } },
  );

const live = [schemaCollection('readings', { timeseries: true })];
const before = readings('from', { value: INT });

describe('MongoMigrationPlanner, a field change of a model in a time-series collection', () => {
  it.each([
    {
      change: 'a new required field',
      to: readings('to', { value: INT, unit: { codecId: 'mongo/string@1' } }),
    },
    { change: 'a removed field', to: readings('to', {}) },
    { change: 'a cast that keeps every value', to: readings('to', { value: DOUBLE }) },
    { change: 'a type change with no cast', to: readings('to', { value: DATE }) },
  ])('plans nothing for $change, with and without an origin contract', ({ to }) => {
    expect([
      planned(plan({ from: before, to, schema: live })).labels,
      planned(plan({ from: null, to, schema: live })).labels,
    ]).toEqual([[], []]);
  });
});
