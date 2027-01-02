import type { ResolvedMigrationStatement } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import type { PlannerProducedMongoMigration } from '../src/core/migrations/planner-produced-migration';
import {
  type CollectionSpec,
  contract,
  type FieldTypeSpec,
  NS,
  plan,
  refusal,
  schemaCollection,
  settledOperations,
} from './mongo-statement-fixtures';

const OBJECT_ID: FieldTypeSpec = { codecId: 'mongo/objectId@1' };
const STRING: FieldTypeSpec = { codecId: 'mongo/string@1' };

function users(
  seed: string,
  fields: Record<string, FieldTypeSpec>,
  unique: NonNullable<CollectionSpec['unique']> = [],
) {
  return contract(
    seed,
    {
      User: {
        collection: 'users',
        fields: ['_id', 'email', ...Object.keys(fields)],
        types: { _id: OBJECT_ID, email: STRING, ...fields },
      },
    },
    { users: { unique: [...unique] } },
  );
}

const origin = users('from', {});
const live = [schemaCollection('users')];

const NOT_FILLED = (field: string) =>
  `Plan with --backfill ${field} and write their value in migration.ts. With db update, which cannot take --backfill, plan the change with migration plan instead.`;

function warnings(result: ReturnType<typeof plan>) {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  return (result.warnings ?? []).map(({ kind, summary, why }) => ({ kind, summary, why }));
}

/** Each fill the plan writes: its label and the value it sets. */
function fills(result: ReturnType<typeof plan>) {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  return settledOperations(result.plan as PlannerProducedMongoMigration).flatMap((operation) => {
    if (!('run' in operation) || !operation.id.includes('.fill')) return [];
    const update: unknown = operation.run[0]?.command;
    const stages: unknown = Reflect.get(update ?? {}, 'update');
    const set: unknown = Array.isArray(stages) ? Reflect.get(stages[0] ?? {}, '$set') : undefined;
    return [{ label: operation.label, set }];
  });
}

describe('MongoMigrationPlanner, a new required field on a collection with documents', () => {
  it('fills each with the temporary value of its type, typed as the field', () => {
    const types: Record<string, FieldTypeSpec> = {
      name: { codecId: 'mongo/string@1' },
      count: { codecId: 'mongo/int32@1' },
      big: { codecId: 'mongo/int64@1' },
      ratio: { codecId: 'mongo/double@1' },
      price: { codecId: 'mongo/decimal128@1' },
      active: { codecId: 'mongo/bool@1' },
      tags: { codecId: 'mongo/string@1', many: true },
      at: { codecId: 'mongo/date@1' },
      day: { codecId: 'mongo/date-string@1' },
      opens: { codecId: 'mongo/time-string@1' },
      span: { codecId: 'mongo/duration-string@1' },
      owner: { codecId: 'mongo/objectId@1' },
      meta: { codecId: 'mongo/json@1' },
    };

    expect(fills(plan({ from: origin, to: users('to', types), schema: live }))).toEqual([
      {
        label: 'Fill field active in collection users where it is missing or null',
        set: { active: false },
      },
      {
        label: 'Fill field at in collection users where it is missing or null',
        set: { at: { $toDate: '1970-01-01T00:00:00.000Z' } },
      },
      {
        label: 'Fill field big in collection users where it is missing or null',
        set: { big: { $toLong: 0 } },
      },
      {
        label: 'Fill field count in collection users where it is missing or null',
        set: { count: 0 },
      },
      {
        label: 'Fill field day in collection users where it is missing or null',
        set: { day: { $toDate: '1970-01-01T00:00:00.000Z' } },
      },
      {
        label: 'Fill field meta in collection users where it is missing or null',
        set: { meta: { $literal: {} } },
      },
      {
        label: 'Fill field name in collection users where it is missing or null',
        set: { name: { $literal: '' } },
      },
      {
        label: 'Fill field opens in collection users where it is missing or null',
        set: { opens: { $literal: '00:00:00.000' } },
      },
      {
        label: 'Fill field owner in collection users where it is missing or null',
        set: { owner: { $toObjectId: '000000000000000000000000' } },
      },
      {
        label: 'Fill field price in collection users where it is missing or null',
        set: { price: { $toDecimal: '0' } },
      },
      {
        label: 'Fill field ratio in collection users where it is missing or null',
        set: { ratio: { $toDouble: 0 } },
      },
      {
        label: 'Fill field span in collection users where it is missing or null',
        set: { span: { $literal: 'PT0S' } },
      },
      {
        label: 'Fill field tags in collection users where it is missing or null',
        set: { tags: [] },
      },
    ]);
  });

  it('shows the temporary value of a date, a calendar date, a time, a duration, an ObjectId and a Json field as the user writes them', () => {
    const result = plan({
      from: origin,
      to: users('to', {
        at: { codecId: 'mongo/date@1' },
        day: { codecId: 'mongo/date-string@1' },
        meta: { codecId: 'mongo/json@1' },
        opens: { codecId: 'mongo/time-string@1' },
        owner: { codecId: 'mongo/objectId@1' },
        span: { codecId: 'mongo/duration-string@1' },
      }),
      schema: live,
    });

    expect(
      result.kind === 'success'
        ? result.temporaryValues.map(({ subject, value }) => [
            subject.kind === 'field' ? subject.field : subject.kind,
            value,
          ])
        : result,
    ).toEqual([
      ['at', '"1970-01-01T00:00:00.000Z"'],
      ['day', '"1970-01-01"'],
      ['meta', '{}'],
      ['opens', '"00:00:00.000"'],
      ['owner', '"000000000000000000000000"'],
      ['span', '"PT0S"'],
    ]);
  });

  it('reads the temporary values from the data types the composed components declare', () => {
    const planned = (frameworkComponents?: []) =>
      fills(
        plan({
          from: origin,
          to: users('to', { name: STRING }),
          schema: live,
          ...(frameworkComponents === undefined ? {} : { frameworkComponents }),
        }),
      ).map(({ label }) => label);

    expect([planned(), planned([])]).toEqual([
      ['Fill field name in collection users where it is missing or null'],
      [],
    ]);
  });

  it('reports each fill as a temporary value of the field', () => {
    const result = plan({
      from: origin,
      to: users('to', { big: { codecId: 'mongo/int64@1' } }),
      schema: live,
    });

    expect(result.kind === 'success' ? result.temporaryValues : result).toEqual([
      {
        operationIndex: 0,
        subject: { kind: 'field', namespaceId: NS, model: 'User', field: 'big' },
        value: '0',
      },
    ]);
  });

  it('fills nothing for a type with no temporary value, an optional field made required, or a field --backfill names', () => {
    const backfill: ResolvedMigrationStatement = {
      kind: 'backfill',
      entity: 'field',
      field: { namespaceId: NS, model: 'User', field: 'plan' },
    };

    expect([
      fills(
        plan({
          from: origin,
          to: users('to', { blob: { codecId: 'mongo/binary@1' } }),
          schema: live,
        }),
      ),
      fills(
        plan({
          from: users('from', { plan: { codecId: 'mongo/string@1', nullable: true } }),
          to: users('to', { plan: STRING }),
          schema: live,
        }),
      ),
    ]).toEqual([[], []]);
    const backfilled = plan({
      from: origin,
      to: users('to', { plan: STRING }),
      schema: live,
      statements: [backfill],
    });
    expect(backfilled.kind === 'success' ? backfilled.temporaryValues : backfilled).toEqual([]);
  });

  it("fills a variant's new field in that variant's documents only", () => {
    const tasks = (seed: string, bugFields: readonly string[]) =>
      contract(
        seed,
        {
          Task: {
            collection: 'tasks',
            fields: ['_id', 'type'],
            types: { _id: OBJECT_ID },
            discriminator: 'type',
            variants: { Bug: 'bug' },
          },
          Bug: { collection: 'tasks', fields: [...bugFields], base: 'Task' },
        },
        { tasks: {} },
      );

    expect(
      fills(
        plan({
          from: tasks('from', []),
          to: tasks('to', ['severity']),
          schema: [schemaCollection('tasks')],
        }),
      ),
    ).toEqual([
      {
        label:
          'Fill field severity in collection tasks where it is missing or null in documents whose type is "bug"',
        set: { severity: { $literal: '' } },
      },
    ]);
  });

  it('gives a new required field under a unique index no temporary value, and warns that applying may stop', () => {
    const result = plan({
      from: origin,
      to: users('to', { code: STRING }, ['code']),
      schema: live,
    });

    expect({ fills: fills(result), warnings: warnings(result) }).toEqual({
      fills: [],
      warnings: [
        {
          kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
          summary: 'New required field "User.code" gets no value in the existing documents',
          why: `A unique index covers it or a field inside it, and one temporary value in every document could break the index, so the documents already in the collection will not have the field, and building the index may stop the apply if more than one of them lacks it. ${NOT_FILLED('User.code')}`,
        },
      ],
    });
  });

  it('gives a new required list no empty list when a unique index covers a field inside it', () => {
    const items: FieldTypeSpec = { codecId: 'mongo/string@1', many: true };
    const planWith = (unique: string) =>
      plan({ from: origin, to: users('to', { items }, [unique]), schema: live });

    expect(fills(planWith('items.sku'))).toEqual([]);
    expect(warnings(planWith('items.sku'))).toMatchObject([
      { summary: 'New required field "User.items" gets no value in the existing documents' },
    ]);
    expect(fills(planWith('items_old.sku'))).toHaveLength(1);
  });

  it.each([
    [
      'gives an empty list',
      'sparse, with every key inside the list',
      { keys: ['items.sku', 'items.qty'], sparse: true },
      1,
    ],
    ['gives no empty list', 'sparse, on the list itself', { keys: ['items'], sparse: true }, 0],
    [
      'gives no empty list',
      'sparse, with a key outside the list',
      { keys: ['items.sku', 'email'], sparse: true },
      0,
    ],
    [
      'gives no empty list',
      'filtered',
      { keys: ['items.sku'], partialFilterExpression: { 'items.sku': { $gte: '' } } },
      0,
    ],
  ] as const)(
    '%s to a new required list when the unique index is %s',
    (_, _index, unique, count) => {
      const items: FieldTypeSpec = { codecId: 'mongo/string@1', many: true };
      const result = plan({ from: origin, to: users('to', { items }, [unique]), schema: live });

      expect(fills(result)).toHaveLength(count);
      expect(warnings(result)).toHaveLength(1 - count);
    },
  );

  it('warns for each new required field whose type has no temporary value, and for none an optional field made required or a --backfill gives a value', () => {
    const backfill: ResolvedMigrationStatement = {
      kind: 'backfill',
      entity: 'field',
      field: { namespaceId: NS, model: 'User', field: 'plan' },
    };
    const noTemporaryValue = (field: string) => ({
      kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
      summary: `New required field "${field}" gets no value in the existing documents`,
      why: `The plan has no temporary value for its type, so the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator. ${NOT_FILLED(field)}`,
    });

    expect([
      warnings(
        plan({
          from: origin,
          to: users('to', {
            blob: { codecId: 'mongo/binary@1' },
            raw: { codecId: 'mongo/bson@1' },
            embedding: { codecId: 'mongo/vector@1' },
          }),
          schema: live,
        }),
      ),
      warnings(
        plan({
          from: users('from', { plan: { codecId: 'mongo/string@1', nullable: true } }),
          to: users('to', { plan: STRING }),
          schema: live,
        }),
      ),
      warnings(
        plan({
          from: origin,
          to: users('to', { plan: STRING }),
          schema: live,
          statements: [backfill],
        }),
      ),
    ]).toEqual([
      [
        noTemporaryValue('User.blob'),
        noTemporaryValue('User.embedding'),
        noTemporaryValue('User.raw'),
      ],
      [],
      [],
    ]);
  });

  it('warns for a new required enum field', () => {
    const withRole = (seed: string, fields: readonly string[]) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', ...fields],
            types: { _id: OBJECT_ID, role: { codecId: 'mongo/string@1', valueSet: 'Role' } },
          },
        },
        { users: {} },
        {},
        { Role: { members: { Admin: 'admin', Member: 'member' } } },
      );

    expect(
      warnings(plan({ from: withRole('from', []), to: withRole('to', ['role']), schema: live })),
    ).toEqual([
      {
        kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
        summary: 'New required field "User.role" gets no value in the existing documents',
        why: `The plan has no temporary value for its type, so the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator. ${NOT_FILLED('User.role')}`,
      },
    ]);
  });

  it('refuses a fill in a time-series collection, and in a collection another root model shares', () => {
    const shared = (seed: string, userFields: readonly string[]) =>
      contract(
        seed,
        {
          User: { collection: 'people', fields: ['_id', ...userFields], types: { _id: OBJECT_ID } },
          Admin: { collection: 'people', fields: ['_id'], types: { _id: OBJECT_ID } },
        },
        { people: {} },
      );
    const readings = (seed: string, fields: readonly string[]) =>
      contract(
        seed,
        {
          Reading: {
            collection: 'readings',
            fields: ['_id', 'at', ...fields],
            types: { _id: OBJECT_ID },
          },
        },
        { readings: { timeField: 'at' } },
      );

    expect([
      refusal(
        plan({
          from: shared('from', []),
          to: shared('to', ['plan']),
          schema: [schemaCollection('people')],
        }),
      ).map(({ summary }) => summary),
      refusal(
        plan({
          from: readings('from', []),
          to: readings('to', ['note']),
          schema: [schemaCollection('readings', { timeseries: true })],
        }),
      ).map(({ summary }) => summary),
    ]).toEqual([
      [
        'Cannot fill field "plan" of model "User" in collection "people": model "Admin" is stored in the same collection',
      ],
      ['Cannot fill field "note" in collection "readings": it is a time-series collection'],
    ]);
  });

  describe('beside renames', () => {
    const renamedModel = (seed: string, model: string, fields: readonly string[]) =>
      contract(
        seed,
        { [model]: { collection: 'users', fields: ['_id', ...fields], types: { _id: OBJECT_ID } } },
        { users: {} },
      );

    it('fills a new field of a model renamed without a statement, matched by its collection, as type changes match it', () => {
      expect(
        fills(
          plan({
            from: renamedModel('from', 'Profile', ['name']),
            to: renamedModel('to', 'User', ['name', 'plan']),
            schema: live,
          }),
        ).map(({ label }) => label),
      ).toEqual(['Fill field plan in collection users where it is missing or null']);
    });

    it('fills no field a rename gives its new name', () => {
      expect(
        fills(
          plan({
            from: users('from', { nickname: STRING }),
            to: users('to', { plan: STRING }),
            schema: live,
            statements: [
              {
                kind: 'rename',
                entity: 'field',
                from: { namespaceId: NS, model: 'User', field: 'nickname' },
                to: { namespaceId: NS, model: 'User', field: 'plan' },
              },
            ],
          }),
        ),
      ).toEqual([]);
    });

    it("fills none of a renamed model's fields, and only the field that is new beside the rename", () => {
      const renameModel: ResolvedMigrationStatement = {
        kind: 'rename',
        entity: 'model',
        from: { namespaceId: NS, model: 'Profile' },
        to: { namespaceId: NS, model: 'User' },
      };

      expect([
        fills(
          plan({
            from: renamedModel('from', 'Profile', ['name']),
            to: renamedModel('to', 'User', ['name']),
            schema: live,
            statements: [renameModel],
          }),
        ),
        fills(
          plan({
            from: renamedModel('from', 'Profile', ['name']),
            to: renamedModel('to', 'User', ['name', 'plan']),
            schema: live,
            statements: [renameModel],
          }),
        ).map(({ label }) => label),
      ]).toEqual([[], ['Fill field plan in collection users where it is missing or null']]);
    });
  });

  it("refuses a variant's fill whose discriminator value another root model's variant also has", () => {
    const models = (superFields: readonly string[]) =>
      contract(
        `seed-${superFields.join(',')}`,
        {
          Admin: {
            collection: 'users',
            fields: ['_id', 'kind'],
            types: { _id: OBJECT_ID },
            discriminator: 'kind',
            variants: { SuperAdmin: 'super' },
          },
          SuperAdmin: { collection: 'users', fields: [...superFields], base: 'Admin' },
          Member: {
            collection: 'users',
            fields: ['_id', 'kind'],
            types: { _id: OBJECT_ID },
            discriminator: 'kind',
            variants: { SuperMember: 'super' },
          },
          SuperMember: { collection: 'users', fields: [], base: 'Member' },
        },
        { users: {} },
      );

    expect(
      refusal(plan({ from: models([]), to: models(['level']), schema: live })).map(
        ({ summary }) => summary,
      ),
    ).toEqual([
      'Cannot fill field "level" of model "SuperAdmin" in collection "users": models "Member" and "SuperMember" are stored in the same collection',
    ]);
  });
});
