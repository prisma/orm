import type {
  MigrationSubject,
  ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import type { PlannerProducedMongoMigration } from '../src/core/migrations/planner-produced-migration';
import {
  type CollectionSpec,
  contract,
  type FieldTypeSpec,
  listedOperations,
  type ModelSpec,
  NS,
  plan,
  refusal,
  schemaCollection,
} from './mongo-statement-fixtures';

const OBJECT_ID: FieldTypeSpec = { codecId: 'mongo/objectId@1' };
const STRING: FieldTypeSpec = { codecId: 'mongo/string@1' };
const OPTIONAL_STRING: FieldTypeSpec = { codecId: 'mongo/string@1', nullable: true };
const INT: FieldTypeSpec = { codecId: 'mongo/int32@1' };
const DATE: FieldTypeSpec = { codecId: 'mongo/date@1' };

function voField(valueObject: string, extra: Partial<FieldTypeSpec> = {}): FieldTypeSpec {
  return { codecId: '', valueObject, ...extra };
}

/** Users holding addresses as a list; `address` gives the fields of `Address`. */
function users(
  seed: string,
  address: Record<string, FieldTypeSpec>,
  collection: CollectionSpec = {},
  userTypes: Record<string, FieldTypeSpec> = {},
) {
  const types = { addresses: voField('Address', { many: true }), ...userTypes };
  return contract(
    seed,
    {
      User: {
        collection: 'users',
        fields: ['_id', ...Object.keys(types)],
        types: { _id: OBJECT_ID, ...types },
      },
    },
    { users: collection },
    { Address: address },
  );
}

/** Users embedding a list of `Address` documents; `address` gives the embedded model's fields. */
function embeddingUsers(seed: string, address: Record<string, FieldTypeSpec>) {
  return contract(
    seed,
    {
      User: {
        collection: 'users',
        fields: ['_id'],
        types: { _id: OBJECT_ID },
        embeds: { addresses: { field: 'addresses', model: 'Address' } },
      },
      Address: { owner: 'User', fields: Object.keys(address), types: address },
    },
    { users: {} },
  );
}

const live = [schemaCollection('users')];

const addressField = (field: string) => ({ namespaceId: NS, valueObject: 'Address', field });

const backfillAddress = (field: string): ResolvedMigrationStatement => ({
  kind: 'backfill',
  entity: 'valueObjectField',
  field: addressField(field),
});

const addressSubject = (field: string): MigrationSubject => ({
  kind: 'valueObjectField',
  ...addressField(field),
});

/** The fill calls of the plan's migration.ts, without white space. */
function fillCalls(result: ReturnType<typeof plan>): readonly string[] {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  const source = (result.plan as PlannerProducedMongoMigration)
    .renderTypeScript(workspaceMigrationModule.mongo)
    .replace(/\s+/g, '')
    .replace(/,\}/g, '}');
  return source.match(/fillStoredKey\(\{.*?\}\)(?=,|\])/g) ?? [];
}

function temporaryValues(result: ReturnType<typeof plan>) {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  return result.temporaryValues;
}

describe('MongoMigrationPlanner, a required field new inside a value object', () => {
  it('fills each object with the temporary value of its type, typed as the field', () => {
    const result = plan({
      from: users('from', { street: STRING }),
      to: users('to', {
        street: STRING,
        count: INT,
        big: { codecId: 'mongo/int64@1' },
        ratio: { codecId: 'mongo/double@1' },
        active: { codecId: 'mongo/bool@1' },
      }),
      schema: live,
    });

    expect({ calls: fillCalls(result), temporaryValues: temporaryValues(result) }).toEqual({
      calls: [
        'fillStoredKey({collection:"users",field:"addresses",path:"$[*].active",value:false})',
        'fillStoredKey({collection:"users",field:"addresses",path:"$[*].big",value:{$toLong:0}})',
        'fillStoredKey({collection:"users",field:"addresses",path:"$[*].count",value:0})',
        'fillStoredKey({collection:"users",field:"addresses",path:"$[*].ratio",value:{$toDouble:0}})',
      ],
      temporaryValues: [
        { operationIndex: 0, subject: addressSubject('active'), value: 'false' },
        { operationIndex: 1, subject: addressSubject('big'), value: '0' },
        { operationIndex: 2, subject: addressSubject('count'), value: '0' },
        { operationIndex: 3, subject: addressSubject('ratio'), value: '0' },
      ],
    });
  });

  it('fills a list field with an empty list and a value object held once, and leaves an optional field made required to the document check', () => {
    const holders = (seed: string, address: Record<string, FieldTypeSpec>) =>
      users(seed, address, {}, { home: voField('Address', { nullable: true }) });

    expect(
      fillCalls(
        plan({
          from: holders('from', { city: OPTIONAL_STRING }),
          to: holders('to', { city: STRING, tags: { codecId: 'mongo/string@1', many: true } }),
          schema: live,
        }),
      ),
    ).toEqual([
      'fillStoredKey({collection:"users",field:"addresses",path:"$[*].tags",value:[]})',
      'fillStoredKey({collection:"users",field:"home",path:"$.tags",value:[]})',
    ]);
  });

  it("fills a variant's value object in that variant's documents only", () => {
    const tasks = (seed: string, address: Record<string, FieldTypeSpec>) =>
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
          Bug: {
            collection: 'tasks',
            fields: ['where'],
            types: { where: voField('Address') },
            base: 'Task',
          },
        },
        { tasks: {} },
        { Address: address },
      );

    expect(
      fillCalls(
        plan({
          from: tasks('from', { street: STRING }),
          to: tasks('to', { street: STRING, zip: STRING }),
          schema: [schemaCollection('tasks')],
        }),
      ),
    ).toEqual([
      'fillStoredKey({collection:"tasks",field:"where",path:"$.zip",value:{$literal:""},filter:{type:"bug"}})',
    ]);
  });

  it('fills a date with the epoch, as at the top level', () => {
    const result = plan({
      from: users('from', { street: STRING }),
      to: users('to', { street: STRING, at: DATE }),
      schema: live,
    });

    expect({ calls: fillCalls(result), temporaryValues: temporaryValues(result) }).toEqual({
      calls: [
        'fillStoredKey({collection:"users",field:"addresses",path:"$[*].at",value:{$toDate:"1970-01-01T00:00:00.000Z"}})',
      ],
      temporaryValues: [
        { operationIndex: 0, subject: addressSubject('at'), value: '"1970-01-01T00:00:00.000Z"' },
      ],
    });
  });

  it('fills nothing for a type with no temporary value, a value object field, or a field under a unique index, and warns that applying will stop', () => {
    const result = (from: ReturnType<typeof users>, to: ReturnType<typeof users>) =>
      plan({ from, to, schema: [schemaCollection('users', { unique: ['addresses.code'] })] });
    const outcomes = [
      result(users('from', {}), users('to', { blob: { codecId: 'mongo/binary@1' } })),
      result(
        contract('from', usersHolding({}), { users: {} }, { Address: {}, Geo: { lat: STRING } }),
        contract(
          'to',
          usersHolding({ geo: voField('Geo') }),
          { users: {} },
          { Address: { geo: voField('Geo') }, Geo: { lat: STRING } },
        ),
      ),
      result(
        users('from', {}, { unique: ['addresses.code'] }),
        users('to', { code: STRING }, { unique: ['addresses.code'] }),
      ),
    ];

    const notFilled = (field: string, reason: string) => [
      {
        kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
        summary: `New required field "${field}" gets no value in the existing documents`,
        why: `${reason} To choose the value, delete the migration this command has just written, run the command again with --backfill ${field}, and write the value in the migration.ts it writes.`,
      },
    ];
    const noTemporaryValue =
      'The plan has no temporary value for its type. The new contract has no validator for the collection, so nothing checks the documents: the change applies, and they stay without the field.';

    expect(
      outcomes.map((outcome) => ({
        calls: fillCalls(outcome),
        temporaryValues: temporaryValues(outcome),
        warnings:
          outcome.kind === 'success'
            ? (outcome.warnings ?? []).map(({ kind, summary, why }) => ({ kind, summary, why }))
            : outcome,
      })),
    ).toEqual([
      { calls: [], temporaryValues: [], warnings: notFilled('Address.blob', noTemporaryValue) },
      {
        calls: [],
        temporaryValues: [],
        warnings: [
          ...notFilled('User.geo', noTemporaryValue),
          ...notFilled('Address.geo', noTemporaryValue),
        ],
      },
      {
        calls: [],
        temporaryValues: [],
        warnings: notFilled(
          'Address.code',
          'A unique index covers it, and one temporary value in every document would break the index, so the documents already in the collection will not have the field, and building the index stops the apply if more than one of them lacks it.',
        ),
      },
    ]);
  });

  it('warns for a new required field with no temporary value in a value object that contains itself', () => {
    const navigation = (seed: string, item: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', 'nav'],
            types: { _id: OBJECT_ID, nav: voField('NavItem') },
          },
        },
        { users: {} },
        { NavItem: { label: STRING, children: voField('NavItem', { many: true }), ...item } },
      );
    const result = plan({
      from: navigation('from', {}),
      to: navigation('to', { blob: { codecId: 'mongo/binary@1' } }),
      schema: live,
    });

    expect(
      result.kind === 'success'
        ? (result.warnings ?? []).map(({ kind, summary }) => ({ kind, summary }))
        : result,
    ).toEqual([
      {
        kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
        summary: 'New required field "NavItem.blob" gets no value in the existing documents',
      },
    ]);
  });

  it('warns for that field when a new collection holding the value object comes before an existing one', () => {
    const navigation = (seed: string, item: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          Article: {
            collection: 'articles',
            fields: ['_id', 'nav'],
            types: { _id: OBJECT_ID, nav: voField('NavItem') },
          },
          User: {
            collection: 'users',
            fields: ['_id', 'nav'],
            types: { _id: OBJECT_ID, nav: voField('NavItem') },
          },
        },
        { articles: {}, users: {} },
        { NavItem: { label: STRING, children: voField('NavItem', { many: true }), ...item } },
      );
    const result = plan({
      from: navigation('from', {}),
      to: navigation('to', { blob: { codecId: 'mongo/binary@1' } }),
      schema: live,
    });

    expect(
      result.kind === 'success' ? (result.warnings ?? []).map(({ summary }) => summary) : result,
    ).toEqual(['New required field "NavItem.blob" gets no value in the existing documents']);
  });

  it('fills nothing for a field a rename gives its new name, and fills it in a new collection never', () => {
    const rename: ResolvedMigrationStatement = {
      kind: 'rename',
      entity: 'valueObjectField',
      from: addressField('zip'),
      to: addressField('code'),
    };

    expect([
      fillCalls(
        plan({
          from: users('from', { zip: STRING }),
          to: users('to', { code: STRING }),
          schema: live,
          statements: [rename],
        }),
      ),
      fillCalls(plan({ from: users('from', {}), to: users('to', { code: STRING }), schema: [] })),
    ]).toEqual([[], []]);
  });

  it('refuses a fill in a time-series collection, and leaves out a collection whose control policy is not managed', () => {
    const readings = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          Reading: {
            collection: 'readings',
            fields: ['_id', 'at', 'place'],
            types: { _id: OBJECT_ID, at: DATE, place: voField('Address') },
          },
        },
        { readings: { timeField: 'at' } },
        { Address: address },
      );

    expect([
      refusal(
        plan({
          from: readings('from', {}),
          to: readings('to', { zip: STRING }),
          schema: [schemaCollection('readings', { timeseries: true })],
        }),
      ).map(({ summary }) => summary),
      fillCalls(
        plan({
          from: users('from', {}, { control: 'tolerated' }),
          to: users('to', { zip: STRING }, { control: 'tolerated' }),
          schema: live,
        }),
      ),
    ]).toEqual([
      [
        'Cannot fill value object field "Address.zip" inside field "place" in collection "readings": it is a time-series collection',
      ],
      [],
    ]);
  });

  it('refuses a --backfill in a time-series collection, carrying the statement', () => {
    const readings = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          Reading: {
            collection: 'readings',
            fields: ['_id', 'at', 'place'],
            types: { _id: OBJECT_ID, at: DATE, place: voField('Address') },
          },
        },
        { readings: { timeField: 'at' } },
        { Address: address },
      );
    const statement = backfillAddress('zip');
    const result = plan({
      from: readings('from', {}),
      to: readings('to', { zip: STRING }),
      schema: [schemaCollection('readings', { timeseries: true })],
      statements: [statement],
    });

    expect(
      result.kind === 'failure'
        ? result.conflicts.map(({ kind, refusedStatement }) => ({ kind, refusedStatement }))
        : result,
    ).toEqual([{ kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED', refusedStatement: statement }]);
  });
});

function usersHolding(types: Record<string, FieldTypeSpec>): Readonly<Record<string, ModelSpec>> {
  const all = { addresses: voField('Address', { many: true }), ...types };
  return {
    User: {
      collection: 'users',
      fields: ['_id', ...Object.keys(all)],
      types: { _id: OBJECT_ID, ...all },
    },
  };
}

describe('MongoMigrationPlanner, a required field new in an embedded model', () => {
  it('fills each embedded document with the temporary value, reported as the field', () => {
    const result = plan({
      from: embeddingUsers('from', { street: STRING }),
      to: embeddingUsers('to', { street: STRING, code: STRING }),
      schema: live,
    });

    expect({
      calls: fillCalls(result),
      temporaryValues: temporaryValues(result),
      warnings: result.kind === 'success' ? (result.warnings ?? []) : result,
    }).toEqual({
      calls: [
        'fillStoredKey({collection:"users",field:"addresses",path:"$[*].code",value:{$literal:""}})',
      ],
      temporaryValues: [
        {
          operationIndex: 0,
          subject: { kind: 'field', namespaceId: NS, model: 'Address', field: 'code' },
          value: '""',
        },
      ],
      warnings: [],
    });
  });
});

describe('MongoMigrationPlanner, --backfill of a field inside a value object or an embedded model', () => {
  it('writes a fill with a placeholder value at each place, and lists it before the value is written', async () => {
    const result = plan({
      from: users('from', {}, {}, { home: voField('Address', { nullable: true }) }),
      to: users('to', { zip: STRING }, {}, { home: voField('Address', { nullable: true }) }),
      schema: live,
      statements: [backfillAddress('zip')],
    });
    if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
    const label = (field: string, path: string) =>
      `Fill key "zip" at path "${path}" in field ${field} of collection users where it is missing or null`;

    expect({
      calls: fillCalls(result),
      operations: await listedOperations(result.plan as PlannerProducedMongoMigration),
      applied: result.appliedStatements.map(({ operationIndexes }) => operationIndexes),
      temporaryValues: result.temporaryValues,
    }).toEqual({
      calls: [
        'fillStoredKey({collection:"users",field:"addresses",path:"$[*].zip",value:placeholder("Address.zip:value")})',
        'fillStoredKey({collection:"users",field:"home",path:"$.zip",value:placeholder("Address.zip:value")})',
      ],
      operations: [
        expect.objectContaining({ label: label('addresses', '$[*]'), operationClass: 'widening' }),
        expect.objectContaining({ label: label('home', '$'), operationClass: 'widening' }),
      ],
      applied: [[0, 1]],
      temporaryValues: [],
    });
  });

  it('writes a fill with a placeholder for a field of an embedded model', () => {
    expect(
      fillCalls(
        plan({
          from: embeddingUsers('from', { street: STRING }),
          to: embeddingUsers('to', { street: STRING, at: DATE }),
          schema: live,
          statements: [
            {
              kind: 'backfill',
              entity: 'field',
              field: { namespaceId: NS, model: 'Address', field: 'at' },
            },
          ],
        }),
      ),
    ).toEqual([
      'fillStoredKey({collection:"users",field:"addresses",path:"$[*].at",value:placeholder("Address.at:value")})',
    ]);
  });

  it('refuses a backfill in a collection whose control policy is not managed', () => {
    expect(
      refusal(
        plan({
          from: users('from', {}, { control: 'tolerated' }),
          to: users('to', { zip: STRING }, { control: 'tolerated' }),
          schema: live,
          statements: [backfillAddress('zip')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot backfill value object field "Address.zip": collection "users" has control policy "tolerated"',
        why: 'Statements fill only fields of collections whose control policy is "managed". Fill the field in the database yourself and leave out this statement.',
      },
    ]);
  });

  it('refuses a backfill through a value object that contains itself, with a route by hand under either command', () => {
    const trees = (seed: string, address: Record<string, FieldTypeSpec>) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', 'tree'],
            types: { _id: OBJECT_ID, tree: voField('Tree') },
          },
        },
        { users: {} },
        {
          Address: address,
          Tree: { at: voField('Address'), children: voField('Tree', { many: true }) },
        },
      );
    expect(
      refusal(
        plan({
          from: trees('from', { street: STRING }),
          to: trees('to', { street: STRING, zip: STRING }),
          schema: live,
          statements: [backfillAddress('zip')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot backfill value object field "Address.zip": field "tree" of collection "users" holds it inside "Tree", which contains itself, so the documents can hold it at any depth',
        why: 'The plan fills a key at every path from a field to its objects, and a type that contains itself has no last path. Fill the key in field "tree" of collection "users" yourself, in a dataTransform operation of the migration.ts that migration plan writes or in mongosh, or leave out this statement.',
      },
    ]);
  });

  it('refuses a backfill of a field that was already required', () => {
    expect(
      refusal(
        plan({
          from: users('from', { zip: STRING }),
          to: users('to', { zip: STRING }),
          schema: live,
          statements: [backfillAddress('zip')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot backfill value object field "Address.zip": no existing object is known to lack it, since the origin contract has no such field that is optional, nor this value object or embedded model without it',
        why: 'A --backfill statement fills a required field that a value object or an embedded model gains, or that was optional. Leave out this statement.',
      },
    ]);
  });

  it('still refuses --convert of a field of an embedded model', () => {
    expect(
      refusal(
        plan({
          from: embeddingUsers('from', { zip: STRING }),
          to: embeddingUsers('to', { zip: INT }),
          schema: live,
          statements: [
            {
              kind: 'convert',
              entity: 'field',
              field: { namespaceId: NS, model: 'Address', field: 'zip' },
            },
          ],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot convert field "Address.zip": model "Address" is embedded in the documents of model "User"',
        why: 'A --convert statement converts a field of a model or a variant. Converting a field inside a value object or an embedded model is not a statement on any database in this release: rewrite the values yourself, in a dataTransform operation of the migration.ts that migration plan writes or in mongosh, and leave out this statement.',
      },
    ]);
  });
});

describe('MongoMigrationPlanner, a value object that loses a field and gains a required one', () => {
  it('removes the old key and fills the new one, and with a rename renames it and fills nothing', () => {
    const rename: ResolvedMigrationStatement = {
      kind: 'rename',
      entity: 'valueObjectField',
      from: addressField('zip'),
      to: addressField('country'),
    };
    const removed = plan({
      from: users('from', { street: STRING, zip: STRING }),
      to: users('to', { street: STRING, country: STRING }),
      schema: live,
    });
    const renamed = plan({
      from: users('from', { street: STRING, zip: STRING }),
      to: users('to', { street: STRING, country: STRING }),
      schema: live,
      statements: [rename],
    });

    expect({
      removed: {
        fills: fillCalls(removed),
        lost: removed.kind === 'success' ? removed.dataLoss.map(({ subject }) => subject) : [],
      },
      renamed: fillCalls(renamed),
    }).toEqual({
      removed: {
        fills: [
          'fillStoredKey({collection:"users",field:"addresses",path:"$[*].country",value:{$literal:""}})',
        ],
        lost: [addressSubject('zip')],
      },
      renamed: [],
    });
  });
});

describe('MongoMigrationPlanner, a required field inside a value object and no origin contract', () => {
  const text = { bsonType: 'string' };
  const schema = (...fields: readonly string[]) => ({
    bsonType: 'object',
    required: ['_id', 'addresses'],
    properties: {
      _id: { bsonType: 'objectId' },
      addresses: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: fields,
          properties: Object.fromEntries(fields.map((field) => [field, text])),
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  });
  const warningsOf = (before: Record<string, unknown>, address: Record<string, FieldTypeSpec>) => {
    const outcome = plan({
      from: null,
      to: users('to', address, { jsonSchema: schema(...Object.keys(address)) }),
      schema: [schemaCollection('users', { jsonSchema: before })],
      fromDatabase: true,
    });
    if (outcome.kind !== 'success') throw new Error(JSON.stringify(outcome.conflicts));
    return (outcome.warnings ?? []).map(({ summary, why }) => ({ summary, why }));
  };

  it('is not filled, and gets a warning when stored objects may lack it', () => {
    const withoutAddresses = {
      bsonType: 'object',
      required: ['_id'],
      properties: { _id: { bsonType: 'objectId' } },
      additionalProperties: false,
    };

    expect({
      new: warningsOf(schema('street'), { street: STRING, code: STRING }),
      optional: warningsOf(schema('street'), { street: STRING, code: OPTIONAL_STRING }),
      stored: warningsOf(schema('street', 'code'), { street: STRING, code: STRING }),
      fieldItselfNew: warningsOf(withoutAddresses, { code: STRING }).map(({ summary }) => summary),
      anyOtherFieldAllowed: warningsOf(
        { ...withoutAddresses, additionalProperties: true },
        { code: STRING },
      ).map(({ summary }) => summary),
    }).toEqual({
      new: [
        {
          summary: 'New required field "Address.code" gets no value in the existing documents',
          why: 'Prisma has no saved copy of the contract the database is at, and without it the plan fills no field inside an object that a document holds. Applying the plan stops while a document that lacks the field fails the new validator. Set the value yourself, only in the documents of this model, before you apply the change: with an update in mongosh that sets bypassDocumentValidation: true, because the old validator may refuse the field.',
        },
      ],
      optional: [],
      stored: [],
      fieldItselfNew: [],
      anyOtherFieldAllowed: [
        'New required field "Address.code" gets no value in the existing documents',
      ],
    });
  });

  it('gets one warning when a value object that contains itself holds it, in itself or in a field, and none when it was there', () => {
    const object = (properties: Record<string, object>) => ({
      bsonType: 'object',
      required: Object.keys(properties),
      properties,
      additionalProperties: false,
    });
    /** `children` has any objects, as a validator describes the type where it repeats. */
    const validator = (tree: readonly string[], address: readonly string[]) => {
      const texts = (fields: readonly string[]) =>
        Object.fromEntries(fields.map((field) => [field, text]));
      return object({
        _id: { bsonType: 'objectId' },
        tree: object({
          ...texts(tree),
          address: object(texts(address)),
          children: { bsonType: 'array', items: { bsonType: 'object' } },
        }),
      });
    };
    const strings = (fields: readonly string[]) =>
      Object.fromEntries(fields.map((field) => [field, STRING]));
    const warningsFor = (tree: readonly string[], address: readonly string[]) => {
      const outcome = plan({
        from: null,
        to: contract(
          'to',
          {
            User: {
              collection: 'users',
              fields: ['_id', 'tree'],
              types: { _id: OBJECT_ID, tree: voField('Tree') },
            },
          },
          { users: { jsonSchema: validator(tree, address) } },
          {
            Address: strings(address),
            Tree: {
              ...strings(tree),
              address: voField('Address'),
              children: voField('Tree', { many: true }),
            },
          },
        ),
        schema: [schemaCollection('users', { jsonSchema: validator(['label'], ['street']) })],
        fromDatabase: true,
      });
      if (outcome.kind !== 'success') throw new Error(JSON.stringify(outcome.conflicts));
      return (outcome.warnings ?? []).map(({ summary }) => summary);
    };

    expect({
      ofTheTypeItself: warningsFor(['label', 'code'], ['street']),
      ofATypeInIt: warningsFor(['label'], ['street', 'code']),
      unchanged: warningsFor(['label'], ['street']),
    }).toEqual({
      ofTheTypeItself: ['New required field "Tree.code" gets no value in the existing documents'],
      ofATypeInIt: ['New required field "Address.code" gets no value in the existing documents'],
      unchanged: [],
    });
  });
});

describe('MongoMigrationPlanner, a required field inside a value object that no --backfill reaches', () => {
  it('says to set the value by hand when a place that holds it has a name no rewrite can address', () => {
    const holding = (seed: string, address: Record<string, FieldTypeSpec>, field: string) =>
      contract(
        seed,
        {
          User: {
            collection: 'users',
            fields: ['_id', 'home'],
            storedAs: { home: field },
            types: { _id: OBJECT_ID, home: voField('Address') },
          },
        },
        { users: {} },
        { Address: address },
      );
    const whyFor = (field: string) => {
      const outcome = plan({
        from: holding('from', {}, field),
        to: holding('to', { blob: { codecId: 'mongo/binary@1' } }, field),
        schema: live,
      });
      if (outcome.kind !== 'success') throw new Error(JSON.stringify(outcome.conflicts));
      return (outcome.warnings ?? []).map(({ why }) => why?.includes('--backfill Address.blob'));
    };

    expect([whyFor('home'), whyFor('home.address')]).toEqual([[true], [false]]);
  });
});
