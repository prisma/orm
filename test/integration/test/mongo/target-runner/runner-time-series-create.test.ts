import { defineContract } from '@internal/mongo/contract-builder';
import { createCollection } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const live = useStatementsDatabase('runner_time_series_create_test');

const empty = contract('empty', {}, {});

const readings = defineContract({}, ({ field, model, type }) => ({
  models: {
    Reading: model('Reading', {
      collection: 'readings',
      fields: {
        _id: field.scalar(type.ObjectId()),
        at: field.scalar(type.DateTime()),
        value: field.scalar(type.Int32()),
      },
      collectionOptions: { timeseries: { timeField: 'at', granularity: 'hours' } },
    }),
  },
}));

describe('a time-series collection created from a contract', () => {
  it(
    'is created without a validator and plans nothing on the next run',
    async () => {
      const { result } = await live.planAndRun(empty, readings);
      expect(result.ok).toBe(true);
      const [info] = await live.db().listCollections({ name: 'readings' }).toArray();
      expect(info).toMatchObject({
        type: 'timeseries',
        options: { timeseries: { timeField: 'at', granularity: 'hours' } },
      });
      expect(info).not.toHaveProperty('options.validator');
      expect(await live.furtherPlanLabels(readings)).toEqual([]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'that MongoDB refuses fails the apply with a structured error naming the operation',
    async () => {
      await live.initMarker(empty);
      const result = await live.runOperations(
        [
          createCollection('readings', {
            timeseries: { timeField: 'at' },
            validator: { $jsonSchema: { bsonType: 'object' } },
          }),
        ],
        empty,
        readings,
      );

      expect(result.ok ? undefined : result.failure).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          "Operation collection.readings.create failed: MongoDB refused the command with error 72 (InvalidOptions): runner_time_series_create_test.readings: 'timeseries' is not allowed with 'validator'",
        why: 'Fix what MongoDB names, then run the command again; operations that already ran are skipped. The failed apply changed nothing.',
        meta: {
          operationId: 'collection.readings.create',
          mongoCode: 72,
          codeName: 'InvalidOptions',
          databaseUnchanged: true,
        },
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
