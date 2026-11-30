import { introspectSchema } from '@internal/adapter-mongo/control';
import { defineContract } from '@internal/mongo/contract-builder';
import type { MongoContract } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationPlanner, mongoTargetDescriptor } from '@internal/target-mongo/control';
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

type ValueType = 'Int32' | 'Double' | 'String' | 'none';

/** Readings of a sensor, with `value` of the given type or left out, and optionally a required `unit`. */
function sensorReadings(value: ValueType, unit: boolean) {
  return defineContract({}, ({ field, model, type }) => ({
    models: {
      Reading: model('Reading', {
        collection: 'readings',
        fields: {
          _id: field.scalar(type.ObjectId()),
          at: field.scalar(type.DateTime()),
          sensor: field.scalar(type.String()),
          ...(value === 'none' ? {} : { value: field.scalar(type[value]()) }),
          ...(unit ? { unit: field.scalar(type.String()) } : {}),
        },
        collectionOptions: { timeseries: { timeField: 'at', metaField: 'sensor' } },
      }),
    },
  }));
}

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

  it(
    'with a metaField keeps the index MongoDB creates for it on the next run',
    async () => {
      const contract = sensorReadings('Int32', false);
      const { result } = await live.planAndRun(empty, contract);
      expect(result.ok).toBe(true);
      const indexes = await live.db().collection('readings').indexes();
      expect(indexes.map(({ name }) => name)).toContain('sensor_1_at_1');
      expect(await live.furtherPlanLabels(contract)).toEqual([]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'plans nothing for a change to its fields, with and without an origin contract',
    async () => {
      const before = sensorReadings('Int32', false);
      await live.planAndRun(empty, before);
      await live
        .db()
        .collection('readings')
        .insertMany([
          { at: new Date('2026-11-30T10:00:00Z'), sensor: 'probe-1', value: 1 },
          { at: new Date('2026-11-30T11:00:00Z'), sensor: 'probe-1', value: 2 },
        ]);
      const labelsOf = async (fromContract: MongoContract | null, to: MongoContract) => {
        const planned = new MongoMigrationPlanner().plan({
          contract: to,
          schema: await introspectSchema(live.db()),
          policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
          fromContract,
          origin: null,
          statements: [],
          frameworkComponents: [mongoTargetDescriptor],
          snapshotsImportPath: '../../snapshots',
        });
        if (planned.kind !== 'success') return planned.conflicts.map(({ summary }) => summary);
        return (planned.plan.operations as readonly AnyMongoMigrationOperation[]).map(
          (operation) => operation.label,
        );
      };
      const changes = [
        sensorReadings('Int32', true),
        sensorReadings('none', false),
        sensorReadings('Double', false),
        sensorReadings('String', false),
      ];

      const labels = [];
      for (const to of changes) {
        labels.push([await labelsOf(before, to), await labelsOf(null, to)]);
      }

      expect(labels).toEqual(changes.map(() => [[], []]));
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
