import { describe, expect, it } from 'vitest';
import type { PlannerProducedMongoMigration } from '../src/core/migrations/planner-produced-migration';
import {
  contract,
  type FieldTypeSpec,
  NS,
  plan,
  planned,
  refusal,
  renameField,
  schemaCollection,
  settledOperations,
} from './mongo-statement-fixtures';

const OBJECT_ID: FieldTypeSpec = { codecId: 'mongo/objectId@1' };
const INT: FieldTypeSpec = { codecId: 'mongo/int32@1' };
const INT64: FieldTypeSpec = { codecId: 'mongo/int64@1' };
const STRING: FieldTypeSpec = { codecId: 'mongo/string@1' };
const DATE: FieldTypeSpec = { codecId: 'mongo/date@1' };
const BOOLEAN: FieldTypeSpec = { codecId: 'mongo/bool@1' };

function closedSchema(properties: Record<string, Record<string, unknown>>) {
  return {
    bsonType: 'object',
    required: ['_id', ...Object.keys(properties)],
    properties: { _id: { bsonType: 'objectId' }, ...properties },
    additionalProperties: false,
  };
}

function users(seed: string, fields: Record<string, FieldTypeSpec>, collection = 'users') {
  const properties = Object.fromEntries(
    Object.entries(fields).map(([field, type]) => [field, schemaOf(type)]),
  );
  return contract(
    seed,
    {
      User: {
        collection,
        fields: ['_id', ...Object.keys(fields)],
        types: { _id: OBJECT_ID, ...fields },
      },
    },
    { [collection]: { jsonSchema: closedSchema(properties) } },
  );
}

const BSON_TYPE: Readonly<Record<string, string>> = {
  'mongo/int32@1': 'int',
  'mongo/int64@1': 'long',
  'mongo/string@1': 'string',
  'mongo/date@1': 'date',
  'mongo/bool@1': 'bool',
  'mongo/double@1': 'double',
};

function schemaOf(type: FieldTypeSpec): Record<string, unknown> {
  const bsonType = BSON_TYPE[type.codecId];
  if (bsonType === undefined) return {};
  return type.many === true ? { bsonType: 'array', items: { bsonType } } : { bsonType };
}

function liveUsers(fields: Record<string, FieldTypeSpec>, collection = 'users') {
  return schemaCollection(collection, {
    jsonSchema: closedSchema(
      Object.fromEntries(Object.entries(fields).map(([field, type]) => [field, schemaOf(type)])),
    ),
  });
}

describe('MongoMigrationPlanner, a field whose type changes', () => {
  describe('with the origin contract', () => {
    it('casts Int to Int64 with nothing asked, before the validator change', () => {
      expect(
        planned(
          plan({
            from: users('from', { age: INT }),
            to: users('to', { age: INT64 }),
            schema: [liveUsers({ age: INT })],
          }),
        ),
      ).toEqual({
        labels: [
          'Cast field age in collection users from int to long',
          'Update validator on users (changed: age)',
        ],
        classes: ['widening', 'widening'],
        applied: [],
        dataLoss: [],
      });
    });

    it('plans only the validator change when the new type takes every old value', () => {
      expect(
        [{ codecId: 'mongo/bson@1' }, { codecId: 'mongo/json@1' }].map(
          (to) =>
            planned(
              plan({
                from: users('from', { age: INT }),
                to: users('to', { age: to }),
                schema: [liveUsers({ age: INT })],
              }),
            ).labels,
        ),
      ).toEqual([
        ['Update validator on users (changed: age)'],
        ['Update validator on users (changed: age)'],
      ]);
    });

    it('asks about a cast that can change or lose values, as a type change of the field', () => {
      expect(
        planned(
          plan({
            from: users('from', { age: STRING }),
            to: users('to', { age: INT }),
            schema: [liveUsers({ age: STRING })],
          }),
        ),
      ).toEqual({
        labels: [
          'Cast field age in collection users from string to int',
          'Update validator on users (changed: age)',
        ],
        classes: ['destructive', 'widening'],
        applied: [],
        dataLoss: [
          {
            operationIndex: 0,
            subject: { kind: 'field', namespaceId: NS, model: 'User', field: 'age' },
            loss: 'typeChange',
            label: 'Cast field age in collection users from string to int',
          },
        ],
      });
    });

    it('casts each element of a list', () => {
      const result = plan({
        from: users('from', { scores: { ...INT, many: true } }),
        to: users('to', { scores: { codecId: 'mongo/double@1', many: true } }),
        schema: [liveUsers({ scores: { ...INT, many: true } })],
      });

      expect(planned(result)).toMatchObject({
        labels: [
          'Cast field scores in collection users from list of int to list of double',
          'Update validator on users (changed: scores)',
        ],
        classes: ['widening', 'widening'],
      });
      const [cast] =
        result.kind === 'success'
          ? settledOperations(result.plan as PlannerProducedMongoMigration)
          : [];
      expect(cast).toMatchObject({
        run: [{ command: { update: [{ $set: { scores: { $map: { input: '$scores' } } } }] } }],
      });
    });

    it("casts a variant's field in that variant's documents only", () => {
      const tasks = (seed: string, severity: FieldTypeSpec) =>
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
            Bug: { collection: 'tasks', fields: ['severity'], types: { severity }, base: 'Task' },
          },
          { tasks: {} },
        );

      expect(
        planned(
          plan({
            from: tasks('from', INT),
            to: tasks('to', INT64),
            schema: [schemaCollection('tasks')],
          }),
        ).labels,
      ).toEqual([
        'Cast field severity in collection tasks from int to long in documents whose type is "bug"',
      ]);
    });

    it('casts a field under its new name after a rename, and before a removal', () => {
      expect(
        planned(
          plan({
            from: users('from', { age: INT, nickname: STRING }),
            to: users('to', { years: INT64 }),
            schema: [liveUsers({ age: INT, nickname: STRING })],
            statements: [renameField('User', 'age', 'User', 'years')],
          }),
        ).labels,
      ).toEqual([
        'Rename field age to years in collection users',
        'Cast field years in collection users from int to long',
        'Remove field nickname from collection users',
        'Update validator on users (added: years; removed: age, nickname)',
      ]);
    });

    it('refuses a type change $convert has no cast for, pointing to --convert', () => {
      expect(
        refusal(
          plan({
            from: users('from', { age: DATE }),
            to: users('to', { age: INT }),
            schema: [liveUsers({ age: DATE })],
          }),
        ),
      ).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot change the type of field "User.age" in collection "users" from date to int: MongoDB has no cast from date to int that keeps what the values mean',
          why: 'Its values cannot be cast, so --delete cannot keep the field. Plan the change with migration plan and --convert User.age, and write the conversion in migration.ts.',
        },
      ]);
    });

    it('refuses String to Boolean, which $convert makes true for every non-empty string', () => {
      expect(
        refusal(
          plan({
            from: users('from', { active: STRING }),
            to: users('to', { active: BOOLEAN }),
            schema: [liveUsers({ active: STRING })],
          }),
        ),
      ).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot change the type of field "User.active" in collection "users" from string to bool: MongoDB has no cast from string to bool that keeps what the values mean',
          why: 'Its values cannot be cast, so --delete cannot keep the field. Plan the change with migration plan and --convert User.active, and write the conversion in migration.ts.',
        },
      ]);
    });

    it('refuses Bson to Boolean, since a Bson field can hold a value $convert makes true', () => {
      expect(
        refusal(
          plan({
            from: users('from', { active: { codecId: 'mongo/bson@1' } }),
            to: users('to', { active: BOOLEAN }),
            schema: [liveUsers({ active: { codecId: 'mongo/bson@1' } })],
          }),
        ).map(({ summary }) => summary),
      ).toEqual([
        'Cannot change the type of field "User.active" in collection "users" from any value to bool: MongoDB has no cast from any value to bool that keeps what the values mean',
      ]);
    });

    it('refuses a type change of a field whose stored name MongoDB reads as a path, naming the field', () => {
      const zip = (seed: string, type: FieldTypeSpec) =>
        contract(
          seed,
          {
            User: {
              collection: 'users',
              fields: ['_id', 'zip'],
              types: { _id: OBJECT_ID, zip: type },
              storedAs: { zip: 'addr.zip' },
            },
          },
          { users: { jsonSchema: closedSchema({ 'addr.zip': schemaOf(type) }) } },
        );

      expect(
        refusal(
          plan({
            from: zip('from', STRING),
            to: zip('to', INT),
            schema: [
              schemaCollection('users', {
                jsonSchema: closedSchema({ 'addr.zip': schemaOf(STRING) }),
              }),
            ],
          }),
        ),
      ).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot change the type of field "User.zip" in collection "users": its stored name "addr.zip" cannot be rewritten: MongoDB reads a name containing "." as a path into embedded documents',
          why: 'A cast or a conversion would have to rewrite the field. Put back the field\'s old type in the contract source, or give the field, with @map, a stored name without "." that does not start with "$"; then run `prisma contract emit`; then run the command again.',
        },
      ]);
    });

    it('refuses a cast in a time-series collection', () => {
      expect(
        refusal(
          plan({
            from: users('from', { age: INT }, 'readings'),
            to: users('to', { age: INT64 }, 'readings'),
            schema: [schemaCollection('readings', { timeseries: true })],
          }),
        ),
      ).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot cast field "age" in collection "readings": it is a time-series collection',
          why: "MongoDB updates the documents of a time-series collection only through its metaField, so the values of the field cannot be cast. Put back the field's old type in the contract source; then run `prisma contract emit`; then run the command again.",
        },
      ]);
    });

    it('refuses a cast in a collection another root model shares without a discriminator', () => {
      const people = (seed: string, age: FieldTypeSpec) =>
        contract(
          seed,
          {
            User: { collection: 'people', fields: ['_id', 'age'], types: { _id: OBJECT_ID, age } },
            Admin: {
              collection: 'people',
              fields: ['_id', 'age'],
              types: { _id: OBJECT_ID, age: INT },
            },
          },
          { people: {} },
        );

      expect(
        refusal(
          plan({
            from: people('from', INT),
            to: people('to', INT64),
            schema: [schemaCollection('people')],
          }),
        ),
      ).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot cast field "age" of model "User" in collection "people": model "Admin" stores it in the same collection',
          why: 'Collection "people" stores several models and no discriminator tells their documents apart, so casting the field would cast it in the documents of "Admin" too. To change it in "User" documents only, move the models to separate collections. Or put back the field\'s old type in the contract source; then run `prisma contract emit`; then run the command again.',
        },
      ]);
    });
  });

  describe('without the origin contract', () => {
    it('finds the type change from the two validators and names the field by its storage name', () => {
      expect(
        planned(
          plan({
            from: null,
            to: users('to', { age: INT }),
            schema: [liveUsers({ age: STRING })],
          }),
        ),
      ).toEqual({
        labels: [
          'Cast field age in collection users from string to int',
          'Update validator on users (changed: age)',
        ],
        classes: ['destructive', 'widening'],
        applied: [],
        dataLoss: [
          {
            operationIndex: 0,
            subject: { kind: 'storage', name: 'users.age' },
            loss: 'typeChange',
            label: 'Cast field age in collection users from string to int',
          },
        ],
      });
    });

    it('refuses a change from a property that takes any value to one type, pointing to --from', () => {
      const destination = contract(
        'to',
        { User: { collection: 'users', fields: ['_id', 'age'], types: { _id: OBJECT_ID } } },
        { users: { jsonSchema: closedSchema({ age: { bsonType: 'int' } }) } },
      );

      expect(
        refusal(
          plan({
            from: null,
            to: destination,
            schema: [schemaCollection('users', { jsonSchema: closedSchema({ age: {} }) })],
          }),
        ).map(({ summary }) => summary),
      ).toEqual([
        'Cannot change the type of field "users.age" in collection "users" from any value to int: MongoDB has no cast from any value to int that keeps what the values mean',
      ]);
    });

    it('reads number in a validator as every numeric type', () => {
      const destination = contract(
        'to',
        { User: { collection: 'users', fields: ['_id', 'age'], types: { _id: OBJECT_ID } } },
        { users: { jsonSchema: closedSchema({ age: { bsonType: 'long' } }) } },
      );

      expect(
        planned(
          plan({
            from: null,
            to: destination,
            schema: [
              schemaCollection('users', {
                jsonSchema: closedSchema({ age: { bsonType: 'number' } }),
              }),
            ],
          }),
        ).labels[0],
      ).toBe('Cast field age in collection users from int, long, double, decimal to long');
    });

    it('refuses Bson to Json, since a Bson field can hold values Json cannot, pointing to --from', () => {
      const live = schemaCollection('users', { jsonSchema: closedSchema({ meta: {} }) });
      const destination = contract(
        'to',
        { User: { collection: 'users', fields: ['_id', 'meta'], types: { _id: OBJECT_ID } } },
        {
          users: {
            jsonSchema: closedSchema({
              meta: { bsonType: ['object', 'array', 'string', 'double', 'int', 'long', 'bool'] },
            }),
          },
        },
      );

      expect(refusal(plan({ from: null, to: destination, schema: [live] }))).toEqual([
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot change the type of field "users.meta" in collection "users" from any value to object, array, string, double, int, long, bool: MongoDB has no cast from any value to object, array, string, double, int, long, bool that keeps what the values mean',
          why: 'Its values cannot be cast, so --delete cannot keep the field. Plan the change with migration plan --from <hash of the migration the database is at> and --convert, and write the conversion in migration.ts.',
        },
      ]);
    });

    it('refuses a cast in a collection two root models share, whichever order the validator lists them in', () => {
      const root = (age: string) => closedSchema({ age: { bsonType: age } });
      const other = closedSchema({ age: { bsonType: 'string' }, name: { bsonType: 'string' } });
      const sharedSchema = (order: 'changed first' | 'changed last', age: string) => ({
        bsonType: 'object',
        anyOf: order === 'changed first' ? [root(age), other] : [other, root(age)],
      });
      const destination = (order: 'changed first' | 'changed last') =>
        contract(
          'to',
          {
            User: { collection: 'users', fields: ['_id', 'age'], types: { _id: OBJECT_ID } },
            Admin: {
              collection: 'users',
              fields: ['_id', 'age', 'name'],
              types: { _id: OBJECT_ID },
            },
          },
          { users: { jsonSchema: sharedSchema(order, 'int') } },
        );

      expect(
        (['changed first', 'changed last'] as const).map((order) =>
          refusal(
            plan({
              from: null,
              to: destination(order),
              schema: [schemaCollection('users', { jsonSchema: sharedSchema(order, 'string') })],
            }),
          ).map(({ summary }) => summary),
        ),
      ).toEqual([
        [
          'Cannot cast field "age" in collection "users": the collection stores several root models',
        ],
        [
          'Cannot cast field "age" in collection "users": the collection stores several root models',
        ],
      ]);
    });

    it('finds no type change when a new root model of a shared collection sorts before the others', () => {
      const note = closedSchema({ age: { bsonType: 'string' }, title: { bsonType: 'string' } });
      const task = closedSchema({ age: { bsonType: 'string' }, done: { bsonType: 'bool' } });
      const article = closedSchema({ age: { bsonType: 'int' } });
      const destination = contract(
        'to',
        {
          Article: { collection: 'items', fields: ['_id', 'age'], types: { _id: OBJECT_ID } },
          Note: { collection: 'items', fields: ['_id', 'age', 'title'], types: { _id: OBJECT_ID } },
          Task: { collection: 'items', fields: ['_id', 'age', 'done'], types: { _id: OBJECT_ID } },
        },
        { items: { jsonSchema: { bsonType: 'object', anyOf: [article, note, task] } } },
      );

      expect(
        planned(
          plan({
            from: null,
            to: destination,
            schema: [
              schemaCollection('items', {
                jsonSchema: { bsonType: 'object', anyOf: [note, task] },
              }),
            ],
          }),
        ).dataLoss,
      ).toEqual([]);
    });

    describe('in a collection several root models share', () => {
      type Fields = Readonly<Record<string, string>>;
      type Models = Readonly<Record<string, Record<string, unknown>>>;
      const model = (fields: Fields) =>
        closedSchema(
          Object.fromEntries(
            Object.entries(fields).map(([field, bsonType]) => [field, { bsonType }]),
          ),
        );
      const Member = model({ name: 'string', level: 'int' });
      const Ticket = model({ title: 'string', level: 'string' });
      const REFUSED =
        'Cannot cast field "level" in collection "items": the collection stores several root models';
      const schemaOf = (models: Models) => ({
        bsonType: 'object',
        anyOf: Object.keys(models)
          .sort()
          .map((name) => models[name]),
      });
      const change = (from: Models, to: Models) =>
        plan({
          from: null,
          to: contract(
            'to',
            Object.fromEntries(
              Object.keys(to).map((name) => [
                name,
                { collection: 'items', fields: ['_id'], types: { _id: OBJECT_ID } },
              ]),
            ),
            { items: { jsonSchema: schemaOf(to) } },
          ),
          schema: [schemaCollection('items', { jsonSchema: schemaOf(from) })],
        });
      const refusals = (from: Models, to: Models) =>
        new Set(refusal(change(from, to)).map(({ summary }) => summary));

      it('finds no type change when a renamed model sorts before another', () => {
        const Task = {
          ...model({ type: 'string', level: 'string' }),
          oneOf: ['bug', 'story'].map((value) => ({
            required: ['type', 'points'],
            properties: { type: { enum: [value] }, points: { bsonType: 'int' } },
            additionalProperties: false,
          })),
        };

        expect(
          [
            change({ Member, Ticket }, { Member, Issue: Ticket }),
            change({ Member, Task }, { Member, Item: Task }),
          ].map((result) => planned(result).labels),
        ).toEqual([['Update validator on items'], ['Update validator on items']]);
      });

      it('refuses a type change that leaves the types of the collection as they are', () => {
        const TextMember = model({ name: 'string', level: 'string' });
        const User = model({ mail: 'string', level: 'int' });

        expect({
          swapped: refusals(
            { Member, Ticket },
            { Member: TextMember, Ticket: model({ title: 'string', level: 'int' }) },
          ),
          oneOfThree: refusals({ Member, Ticket, User }, { Member: TextMember, Ticket, User }),
        }).toEqual({ swapped: new Set([REFUSED]), oneOfThree: new Set([REFUSED]) });
      });

      it('refuses a rename together with another change of the models', () => {
        const Issue = model({ title: 'string', level: 'string', note: 'string' });

        expect(refusals({ Member, Ticket }, { Member, Issue })).toEqual(new Set([REFUSED]));
      });
    });

    it("casts a variant's field in that variant's documents only, read from the validator's variants", () => {
      const tasks = (severity: string) => ({
        bsonType: 'object',
        required: ['_id', 'type'],
        properties: { _id: { bsonType: 'objectId' }, type: { bsonType: 'string' } },
        oneOf: [
          {
            required: ['type', 'severity'],
            properties: { type: { enum: ['bug'] }, severity: { bsonType: severity } },
            additionalProperties: false,
          },
          {
            required: ['type'],
            properties: { type: { enum: ['task'] } },
            additionalProperties: false,
          },
        ],
      });
      const destination = contract(
        'to',
        { Task: { collection: 'tasks', fields: ['_id', 'type'], types: { _id: OBJECT_ID } } },
        { tasks: { jsonSchema: tasks('long') } },
      );

      expect(
        planned(
          plan({
            from: null,
            to: destination,
            schema: [schemaCollection('tasks', { jsonSchema: tasks('int') })],
          }),
        ).labels,
      ).toEqual([
        'Cast field severity in collection tasks from int to long in documents whose type is "bug"',
        'Update validator on tasks (changed: severity)',
      ]);
    });

    it("filters a variant's cast on its discriminator next to a base field with a one-value enum", () => {
      const region = { bsonType: 'string', enum: ['EU'] };
      const tasks = (severity: string) => ({
        bsonType: 'object',
        required: ['_id', 'type', 'region'],
        properties: { _id: { bsonType: 'objectId' }, type: { bsonType: 'string' }, region },
        oneOf: [
          {
            required: ['type', 'severity'],
            properties: { region, type: { enum: ['bug'] }, severity: { bsonType: severity } },
            additionalProperties: false,
          },
          {
            required: ['type'],
            properties: { region, type: { enum: ['task'] } },
            additionalProperties: false,
          },
        ],
      });
      const destination = contract(
        'to',
        { Task: { collection: 'tasks', fields: ['_id', 'type'], types: { _id: OBJECT_ID } } },
        { tasks: { jsonSchema: tasks('long') } },
      );

      expect(
        planned(
          plan({
            from: null,
            to: destination,
            schema: [schemaCollection('tasks', { jsonSchema: tasks('int') })],
          }),
        ).labels[0],
      ).toBe(
        'Cast field severity in collection tasks from int to long in documents whose type is "bug"',
      );
    });

    it('reads null as allowed on both sides, an empty set as any value, and a list through its items', () => {
      const live = schemaCollection('users', {
        jsonSchema: closedSchema({
          age: { bsonType: ['null', 'int'] },
          scores: { bsonType: 'array', items: { bsonType: 'int' } },
          meta: { bsonType: 'object' },
        }),
      });
      const destination = contract(
        'to',
        {
          User: {
            collection: 'users',
            fields: ['_id', 'age', 'scores', 'meta'],
            types: { _id: OBJECT_ID },
          },
        },
        {
          users: {
            jsonSchema: closedSchema({
              age: { bsonType: 'long' },
              scores: { bsonType: 'array', items: { bsonType: 'long' } },
              meta: {},
            }),
          },
        },
      );

      expect(planned(plan({ from: null, to: destination, schema: [live] })).labels).toEqual([
        'Cast field age in collection users from int to long',
        'Cast field scores in collection users from list of int to list of long',
        'Update validator on users (changed: age, scores, meta)',
      ]);
    });
  });
});
