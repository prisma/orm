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

const readings = (
  seed: string,
  fields: Readonly<Record<string, FieldTypeSpec>>,
  shapes: {
    readonly status?: EnumSpec;
    readonly sensor?: Readonly<Record<string, FieldTypeSpec>>;
  } = {},
) =>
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
    shapes.sensor === undefined ? {} : { Sensor: shapes.sensor },
    shapes.status === undefined ? {} : { Status: shapes.status },
  );

const live = [schemaCollection('readings', { timeseries: true })];
const before = readings('from', { value: INT });
const WHY_START =
  'MongoDB updates the documents of a time-series collection only through its metaField, and the collection has no validator for them to fit, so the plan leaves the documents written before as they are:';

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
    {
      change: 'a new required field',
      to: readings('to', { value: INT, unit: STRING }),
      warning: 'field "Reading.unit" is new and required',
      consequence: 'a document written before may lack the field, and the ORM reads it as missing.',
    },
    {
      change: 'a field that becomes required',
      from: readings('from', { value: INT, unit: { ...STRING, nullable: true } }),
      to: readings('to', { value: INT, unit: STRING }),
      warning: 'field "Reading.unit" becomes required',
      consequence: 'a document written before may lack the field, and the ORM reads it as missing.',
    },
    {
      change: 'a removed field',
      to: readings('to', {}),
      warning: 'field "Reading.value" is removed',
      consequence: 'they keep the field, which the ORM no longer reads.',
    },
    {
      change: 'a cast that keeps every value',
      to: readings('to', { value: DOUBLE }),
      warning: 'field "Reading.value" changes type',
      consequence: 'they keep the values of the old type, and the ORM reads them as they are.',
    },
    {
      change: 'a type change with no cast',
      to: readings('to', { value: DATE }),
      warning: 'field "Reading.value" changes type',
      consequence: 'they keep the values of the old type, and the ORM reads them as they are.',
    },
    {
      change: 'a removed enum value',
      from: readings('from', { status: STATUS }, { status: { members: { ON: 'on', OFF: 'off' } } }),
      to: readings('to', { status: STATUS }, { status: { members: { ON: 'on' } } }),
      warning: 'enum value "Status.OFF" is removed from field "Reading.status"',
      consequence: 'a document written before may hold the value, and the ORM reads it as it is.',
    },
    {
      change: 'a new required value object field',
      from: readings('from', { sensor: SENSOR }, { sensor: { id: STRING } }),
      to: readings('to', { sensor: SENSOR }, { sensor: { id: STRING, zone: STRING } }),
      warning: 'value object field "Sensor.zone" is new and required',
      consequence: 'a document written before may lack the field, and the ORM reads it as missing.',
    },
    {
      change: 'a removed value object field',
      from: readings('from', { sensor: SENSOR }, { sensor: { id: STRING, zone: STRING } }),
      to: readings('to', { sensor: SENSOR }, { sensor: { id: STRING } }),
      warning: 'value object field "Sensor.zone" is removed',
      consequence: 'they keep the field, which the ORM no longer reads.',
    },
  ])(
    'plans nothing for $change, with and without an origin contract, and says so',
    ({ from, to, warning, consequence }) => {
      expect(bothCommands(from ?? before, to)).toEqual({
        labels: [[], []],
        warnings: [
          {
            kind: 'timeSeriesDocumentsNotRewritten',
            summary: `documents not rewritten: ${warning} — collection "readings" is a time-series collection`,
            why: `${WHY_START} ${consequence}`,
            meta: { collection: 'readings' },
          },
        ],
      });
    },
  );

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
      warning: 'variant "Bug" is removed',
    },
    {
      change: 'a changed discriminator value',
      to: tasks('to', { Bug: { value: 'defect' }, Epic: { value: 'epic' } }, { timeField: 'at' }),
      warning: 'variant "Bug" changes discriminator value from "bug" to "defect"',
    },
  ])(
    'deletes no documents for $change, with and without an origin contract, and says so',
    ({ to, warning }) => {
      const { labels, warnings } = bothCommands(tasksBefore, to, tasksLive);
      expect({ labels, summaries: warnings.map(({ summary }) => summary) }).toEqual({
        labels: [[], []],
        summaries: [
          `documents not rewritten: ${warning} — collection "tasks" is a time-series collection`,
        ],
      });
      expect(warnings[0]?.why).toBe(`${WHY_START} its documents keep discriminator value "bug".`);
    },
  );
});
