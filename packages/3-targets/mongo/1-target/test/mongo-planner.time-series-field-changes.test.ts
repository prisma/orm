import { describe, expect, it } from 'vitest';
import {
  contract,
  type EnumSpec,
  type FieldTypeSpec,
  plan,
  planned,
  refusal,
  schemaCollection,
} from './mongo-statement-fixtures';
import { tasks } from './mongo-variant-fixtures';

const OBJECT_ID: FieldTypeSpec = { codecId: 'mongo/objectId@1' };
const DATE: FieldTypeSpec = { codecId: 'mongo/date@1' };
const INT: FieldTypeSpec = { codecId: 'mongo/int32@1' };
const DOUBLE: FieldTypeSpec = { codecId: 'mongo/double@1' };
const STRING: FieldTypeSpec = { codecId: 'mongo/string@1' };
const STATUS: FieldTypeSpec = { ...STRING, valueSet: 'Status' };
const SENSOR: FieldTypeSpec = { codecId: 'mongo/object@1', valueObject: 'Sensor' };
const ON_OFF: EnumSpec = { members: { ON: 'on', OFF: 'off' } };

const readings = (
  seed: string,
  fields: Readonly<Record<string, FieldTypeSpec>>,
  shapes: {
    readonly status?: EnumSpec;
    readonly sensor?: Readonly<Record<string, FieldTypeSpec>>;
    readonly storedAs?: Readonly<Record<string, string>>;
  } = {},
) =>
  contract(
    seed,
    {
      Reading: {
        collection: 'readings',
        fields: ['_id', 'at', ...Object.keys(fields)],
        types: { _id: OBJECT_ID, at: DATE, ...fields },
        ...(shapes.storedAs === undefined ? {} : { storedAs: shapes.storedAs }),
      },
    },
    { readings: { timeField: 'at' } },
    shapes.sensor === undefined ? {} : { Sensor: shapes.sensor },
    shapes.status === undefined ? {} : { Status: shapes.status },
  );

const withParts = (seed: string, part: Readonly<Record<string, FieldTypeSpec>>) =>
  contract(
    seed,
    {
      Reading: {
        collection: 'readings',
        fields: ['_id', 'at'],
        types: { _id: OBJECT_ID, at: DATE },
        embeds: { parts: { field: 'parts', model: 'Part' } },
      },
      Part: { owner: 'Reading', fields: Object.keys(part), types: part },
    },
    { readings: { timeField: 'at' } },
  );

const live = [schemaCollection('readings', { timeseries: true })];
const before = readings('from', { value: INT });

function bothCommands(
  from: ReturnType<typeof contract>,
  to: ReturnType<typeof contract>,
  schema = live,
) {
  const withOrigin = plan({ from, to, schema });
  return {
    labels: [planned(withOrigin).labels, planned(plan({ from: null, to, schema })).labels],
    warnings: withOrigin.kind === 'success' ? (withOrigin.warnings ?? []) : [],
  };
}

describe('MongoMigrationPlanner, a change to a model in a time-series collection', () => {
  it.each([
    { change: 'a new required field', to: readings('to', { value: INT, unit: STRING }) },
    {
      change: 'a field that becomes required',
      from: readings('from', { value: INT, unit: { ...STRING, nullable: true } }),
      to: readings('to', { value: INT, unit: STRING }),
    },
    { change: 'a removed field', to: readings('to', {}) },
    { change: 'a cast that keeps every value', to: readings('to', { value: DOUBLE }) },
    { change: 'a type change with no cast', to: readings('to', { value: DATE }) },
    {
      change: 'a removed enum value',
      from: readings('from', { status: STATUS }, { status: ON_OFF }),
      to: readings('to', { status: STATUS }, { status: { members: { ON: 'on' } } }),
    },
    {
      change: 'a new required value object field',
      from: readings('from', { sensor: SENSOR }, { sensor: { id: STRING } }),
      to: readings('to', { sensor: SENSOR }, { sensor: { id: STRING, zone: STRING } }),
    },
    {
      change: 'a removed value object field',
      from: readings('from', { sensor: SENSOR }, { sensor: { id: STRING, zone: STRING } }),
      to: readings('to', { sensor: SENSOR }, { sensor: { id: STRING } }),
    },
    {
      change: 'a value object field that changes type',
      from: readings('from', { sensor: SENSOR }, { sensor: { id: STRING } }),
      to: readings('to', { sensor: SENSOR }, { sensor: { id: INT } }),
    },
    {
      change: 'a value object field that gains an enum',
      from: readings('from', { sensor: SENSOR }, { sensor: { id: STRING } }),
      to: readings('to', { sensor: SENSOR }, { sensor: { id: STATUS }, status: ON_OFF }),
    },
    {
      change: 'a field of an embedded model that changes type',
      from: withParts('from', { sku: INT }),
      to: withParts('to', { sku: STRING }),
    },
    {
      change: 'a new required field of an embedded model',
      from: withParts('from', { sku: INT }),
      to: withParts('to', { sku: INT, note: STRING }),
    },
    {
      change: 'a removed field of an embedded model',
      from: withParts('from', { sku: INT, note: STRING }),
      to: withParts('to', { sku: INT }),
    },
  ])(
    'plans nothing and warns of nothing for $change, with and without an origin contract',
    ({ from, to }) => {
      expect(bothCommands(from ?? before, to)).toEqual({ labels: [[], []], warnings: [] });
    },
  );

  it.each([
    { route: 'directly', sensor: SENSOR },
    { route: 'through a union', sensor: { codecId: '', union: ['Sensor', 'Gauge'] } },
    { route: 'through a dictionary', sensor: { ...SENSOR, dict: true } },
    {
      route: 'through another value object',
      sensor: { codecId: 'mongo/object@1', valueObject: 'Mount' },
    },
  ])(
    'warns of a value object field that changes type when a collection with a validator also holds the value object $route',
    ({ sensor }) => {
      const sensors = (seed: string, id: FieldTypeSpec) =>
        contract(
          seed,
          {
            Reading: {
              collection: 'readings',
              fields: ['_id', 'at', 'sensor'],
              types: { _id: OBJECT_ID, at: DATE, sensor: SENSOR },
            },
            Device: {
              collection: 'devices',
              fields: ['_id', 'sensor'],
              types: { _id: OBJECT_ID, sensor },
            },
          },
          { readings: { timeField: 'at' }, devices: {} },
          { Sensor: { id }, Gauge: { level: INT }, Mount: { sensor: SENSOR } },
        );
      const result = plan({
        from: sensors('from', STRING),
        to: sensors('to', INT),
        schema: [...live, schemaCollection('devices')],
      });

      expect(
        result.kind === 'success'
          ? (result.warnings ?? []).map(({ kind, summary }) => ({ kind, summary }))
          : result.conflicts,
      ).toEqual([
        {
          kind: 'documentsNotRewritten',
          summary: 'Field "Sensor.id" of a value object changes type',
        },
      ]);
    },
  );

  it('warns of nothing for a value object field that changes type when only a time-series model holds the value object, through a union', () => {
    const probes = (seed: string, id: FieldTypeSpec) =>
      contract(
        seed,
        {
          Reading: {
            collection: 'readings',
            fields: ['_id', 'at', 'device'],
            types: {
              _id: OBJECT_ID,
              at: DATE,
              device: { codecId: '', union: ['Sensor', 'Gauge'] },
            },
          },
        },
        { readings: { timeField: 'at' } },
        { Sensor: { id }, Gauge: { level: INT } },
      );

    expect(bothCommands(probes('from', STRING), probes('to', INT))).toEqual({
      labels: [[], []],
      warnings: [],
    });
  });

  it('refuses a contract that drops the time-series option, as a change MongoDB does not support', () => {
    const plain = contract(
      'to',
      {
        Reading: {
          collection: 'readings',
          fields: ['_id', 'at'],
          types: { _id: OBJECT_ID, at: DATE },
        },
      },
      { readings: {} },
    );
    expect(refusal(plan({ from: before, to: plain, schema: live }))).toEqual([
      {
        kind: 'policy-violation',
        summary: "Cannot change immutable collection option 'timeseries' on readings",
        why: "MongoDB does not support modifying the 'timeseries' option after collection creation",
      },
    ]);
  });

  it('refuses a new stored name for a field with an origin contract', () => {
    const stored = readings('to', { value: INT }, { storedAs: { value: 'reading' } });

    expect(
      refusal(plan({ from: before, to: stored, schema: live })).map(({ summary }) => summary),
    ).toEqual([
      'Cannot rename field "value" to "reading" in collection "readings": collection "readings" is a time-series collection',
    ]);
  });

  const tasksBefore = tasks(
    'from',
    { Bug: { value: 'bug' }, Epic: { value: 'epic' } },
    { timeField: 'at' },
  );
  const tasksLive = [schemaCollection('tasks', { timeseries: true })];

  it.each([
    {
      change: 'a removed variant',
      to: tasks('to', { Epic: { value: 'epic' } }, { timeField: 'at' }),
    },
    {
      change: 'a changed discriminator value',
      to: tasks('to', { Bug: { value: 'defect' }, Epic: { value: 'epic' } }, { timeField: 'at' }),
    },
  ])(
    'deletes no documents and warns of nothing for $change, with and without an origin contract',
    ({ to }) => {
      expect(bothCommands(tasksBefore, to, tasksLive)).toEqual({ labels: [[], []], warnings: [] });
    },
  );
});
