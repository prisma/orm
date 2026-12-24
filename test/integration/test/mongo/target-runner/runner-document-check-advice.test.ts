import {
  documentFitOf,
  MongoCollection,
  storedDocumentOf,
  validatorShapesOf,
} from '@internal/mongo-contract';
import { collMod, renameField } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { contract } from './runner-statements-fixtures';
import { useUsersDatabase } from './runner-users-fixtures';

const live = useUsersDatabase('runner_document_check_advice_test');

describe('MongoMigrationRunner, --backfill advice in a collection several root models share', () => {
  it(
    "names --backfill for a variant's field that the other root model's documents cannot hold",
    async () => {
      const items = (bugRequires: readonly string[]) => ({
        bsonType: 'object',
        anyOf: [
          {
            required: ['_id', 'type'],
            properties: { _id: { bsonType: 'objectId' }, type: { bsonType: 'string' } },
            oneOf: [
              {
                required: ['type', ...bugRequires],
                properties: {
                  _id: { bsonType: 'objectId' },
                  type: { enum: ['bug'] },
                  severity: { bsonType: 'string' },
                },
                additionalProperties: false,
              },
            ],
          },
          {
            required: ['_id', 'text'],
            properties: { _id: { bsonType: 'objectId' }, text: { bsonType: 'string' } },
            additionalProperties: false,
          },
        ],
      });
      await live.db().createCollection('items', { validator: { $jsonSchema: items([]) } });
      await live.db().collection('items').insertOne({ type: 'bug' });
      const destination = contract(
        'dest',
        {
          Task: { collection: 'items', fields: ['_id', 'type'], variants: { Bug: 'bug' } },
          Bug: { collection: 'items', fields: ['severity'], base: 'Task' },
          Note: { collection: 'items', fields: ['_id', 'text'] },
        },
        { items: new MongoCollection({}) },
      );

      const result = await live.run(
        [
          collMod(
            'items',
            { validator: { $jsonSchema: items(['severity']) } },
            { id: 'validator.items.update', checkDocuments: true },
          ),
        ],
        destination,
      );

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        advice: result.failure.why?.includes(
          'To give "severity" values you choose, plan the change with --backfill Bug.severity, as the steps to take describe.',
        ),
        rowsWithoutValue: result.failure.meta.rowsWithoutValue,
      }).toEqual({
        advice: true,
        rowsWithoutValue: [
          {
            field: { kind: 'field', namespaceId: 'unbound', model: 'Bug', field: 'severity' },
            reason: 'newField',
            rows: 1,
            operationIndex: 0,
          },
        ],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, the document check in a collection with several kinds of document', () => {
  const ID = { _id: { bsonType: 'objectId' } };
  const STRING = { bsonType: 'string' };
  const closed = (properties: Record<string, object>, required: readonly string[]) => ({
    bsonType: 'object',
    required: ['_id', ...required],
    properties: { ...ID, ...properties },
    additionalProperties: false,
  });
  const changeItems = (jsonSchema: Record<string, unknown>) =>
    collMod(
      'items',
      { validator: { $jsonSchema: jsonSchema } },
      { id: 'validator.items.update', checkDocuments: true },
    );
  const whyOf = async (
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    document: Record<string, unknown>,
    models: Parameters<typeof contract>[1] = {},
  ) => {
    await live.db().createCollection('items', { validator: { $jsonSchema: before } });
    await live
      .db()
      .collection('items')
      .insertOne({ ...document }, { bypassDocumentValidation: true });
    const result = await live.run(
      [changeItems(after)],
      contract('dest', models, { items: new MongoCollection({}) }),
    );
    if (result.ok) throw new Error('Expected the validator change to stop at its document check');
    return result.failure.why ?? '';
  };

  it(
    'names the field of the model the document belongs to, not one another model newly requires',
    async () => {
      const user = (required: readonly string[]) =>
        closed({ email: STRING, plan: STRING }, required);
      const task = (title: string) => closed({ title: { bsonType: title } }, ['title']);

      const why = await whyOf(
        { bsonType: 'object', anyOf: [task('int'), user(['email'])] },
        { bsonType: 'object', anyOf: [user(['email', 'plan']), task('string')] },
        { title: 5 },
      );

      expect(why.split(' Find them all')[0]).toMatch(
        /^This validator change changes what "title" accepts\. It has _id ObjectId\("[0-9a-f]{24}"\)\. That document holds a value of type int in "title", which the new validator does not allow there\.$/,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'says so when the document could be of several kinds, and what each lacks',
    async () => {
      const why = await whyOf(
        closed({}, []),
        {
          bsonType: 'object',
          anyOf: [closed({ text: STRING }, ['text']), closed({ title: STRING }, ['title'])],
        },
        {},
        {
          Task: { collection: 'items', fields: ['_id', 'title'] },
          Note: { collection: 'items', fields: ['_id', 'text'] },
        },
      );

      expect(why).toContain(
        'The new validator describes several kinds of document, and that document does not say which it is. Read as "Note", it has no "text". Read as "Task", it has no "title".',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'gives both ways on from a field the new validator has nowhere, and says the model may be gone',
    async () => {
      const member = closed({ name: STRING }, ['name']);
      const ticket = (...fields: readonly string[]) =>
        closed(Object.fromEntries(fields.map((field) => [field, STRING])), fields);

      const why = await whyOf(
        { bsonType: 'object', anyOf: [member, ticket('title', 'note')] },
        { bsonType: 'object', anyOf: [member, ticket('title')] },
        { title: 'Fix it', note: 'n' },
      );

      expect(why).toContain('That document has "note", a field the new validator does not name.');
      expect(why).toContain(
        'It may belong to a model that is no longer in the contract: then delete it, or move it to another collection, instead of changing it.',
      );
      expect(why).toContain(
        'No kind of document in the new validator has "note". If its values can go, this removes them from every document of the collection: db.runCommand({ update: "items", updates: [{ q: { "note": { $exists: true } }, u: { $unset: { "note": "" } }, multi: true }], bypassDocumentValidation: true }). If it was renamed, keep the values: plan the change with db update --rename <Model>.<old field>:<Model>.<new field>.',
      );
      await live.db().command({
        update: 'items',
        updates: [{ q: { note: { $exists: true } }, u: { $unset: { note: '' } }, multi: true }],
        bypassDocumentValidation: true,
      });
      expect(
        await live
          .db()
          .collection('items')
          .findOne({}, { projection: { _id: 0 } }),
      ).toEqual({
        title: 'Fix it',
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'keeps the count, the _id and the query when the document is too large to read with its types',
    async () => {
      const list = closed({ list: { bsonType: 'array', items: { bsonType: 'string' } } }, ['list']);

      const why = await whyOf(closed({}, []), list, {
        list: Array.from({ length: 600_000 }, (_, index) => index + 0.5),
      });

      expect(why).toMatch(/^It has _id ObjectId\("[0-9a-f]{24}"\)\. Find them all with /);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names a problem five objects deep, and says where the reason lies when it is deeper',
    async () => {
      const nest = (depth: number, innermost: object): object =>
        depth === 0
          ? innermost
          : {
              bsonType: 'object',
              properties: { n: nest(depth - 1, innermost) },
              additionalProperties: false,
            };
      const stored = (depth: number, value: unknown): unknown =>
        depth === 0 ? value : { n: stored(depth - 1, value) };
      const schema = (depth: number) => closed({ n: nest(depth, STRING) }, ['n']);

      const reachable = await whyOf(closed({}, []), schema(5), { n: stored(5, 5) });
      await live.db().dropCollection('items');
      const deeper = await whyOf(closed({}, []), schema(7), { n: stored(7, 5) });

      expect([
        reachable.includes('holds a value of type int in "n.n.n.n.n.n"'),
        deeper.includes(
          'The reason lies deeper in that document than Prisma reads, in "n.n.n.n.n.n".',
        ),
      ]).toEqual([true, true]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'finds the same problems as documentFitOf does in the document the driver reads',
    async () => {
      const schema = closed(
        {
          point: { bsonType: 'object', enum: [{ x: 1 }] },
          range: { bsonType: 'array', enum: [[1, 2]] },
          lines: {
            bsonType: 'array',
            items: {
              bsonType: 'object',
              required: ['qty'],
              properties: { qty: { bsonType: 'long' } },
            },
          },
          total: { bsonType: 'double' },
        },
        ['point', 'range', 'lines', 'total'],
      );
      const why = await whyOf(closed({}, []), schema, {
        point: { x: 1 },
        range: [1, 2],
        lines: [{ qty: 1 }, {}],
        total: 5,
      });
      const document = await live.db().collection('items').findOne({}, { promoteValues: false });
      const fit = documentFitOf(storedDocumentOf(document ?? {}), validatorShapesOf(schema));

      expect({
        script:
          fit.kind === 'misfits' &&
          fit.misfits.map(({ problems }) =>
            problems.map(({ kind, path }) => `${String(kind)} ${path.join('.')}`),
          ),
        migration: why.match(/That document .*?\. /)?.[0],
      }).toEqual({
        script: [['type lines.qty', 'missing lines.qty', 'type total']],
        migration:
          'That document holds a value of type int in "lines.qty", which the new validator does not allow there, has no "lines.qty", and holds a value of type int in "total", which the new validator does not allow there. ',
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names no --backfill for a field only other variants need',
    async () => {
      const tasks = (title: string, bugRequires: readonly string[]) => {
        const base = { ...ID, type: STRING, title: { bsonType: title } };
        return {
          bsonType: 'object',
          required: ['_id', 'type', 'title'],
          properties: base,
          oneOf: [
            {
              required: ['type', ...bugRequires],
              properties: { ...base, type: { enum: ['bug'] }, severity: STRING },
              additionalProperties: false,
            },
            {
              required: ['type'],
              properties: { ...base, type: { enum: ['story'] } },
              additionalProperties: false,
            },
          ],
        };
      };

      const why = await whyOf(
        tasks('int', []),
        tasks('string', ['severity']),
        { type: 'story', title: 5 },
        {
          Task: {
            collection: 'items',
            fields: ['_id', 'type', 'title'],
            variants: { Bug: 'bug', Story: 'story' },
          },
          Bug: { collection: 'items', fields: ['severity'], base: 'Task' },
          Story: { collection: 'items', fields: [], base: 'Task' },
        },
      );

      expect({
        named: why.includes('holds a value of type int in "title"'),
        severity: why.replace(/find\(.*\) in mongosh/, '').includes('severity'),
      }).toEqual({ named: true, severity: false });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, --backfill advice for a new discriminator beside the old one', () => {
  it(
    'names the new discriminator as required and --backfill for it when the old one is kept as a field',
    async () => {
      const tasks = (discriminator: string, others: readonly string[]) => ({
        bsonType: 'object',
        required: ['_id', discriminator, ...others],
        properties: Object.fromEntries([
          ['_id', { bsonType: 'objectId' }],
          ...[discriminator, ...others].map((field) => [field, { bsonType: 'string' }]),
        ]),
        oneOf: [
          {
            required: [discriminator],
            properties: { [discriminator]: { enum: ['bug'] } },
          },
        ],
      });
      await live.db().createCollection('tasks', { validator: { $jsonSchema: tasks('type', []) } });
      await live.db().collection('tasks').insertOne({ type: 'bug' });
      const destination = contract(
        'dest',
        {
          Task: {
            collection: 'tasks',
            fields: ['_id', 'kind', 'type'],
            variants: { Bug: 'bug' },
            discriminator: 'kind',
          },
          Bug: { collection: 'tasks', fields: [], base: 'Task' },
        },
        { tasks: new MongoCollection({}) },
      );

      const result = await live.run(
        [
          collMod(
            'tasks',
            { validator: { $jsonSchema: tasks('kind', ['type']) } },
            { id: 'validator.tasks.update', checkDocuments: true },
          ),
        ],
        destination,
      );

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        required: result.failure.why?.includes('This validator change makes "kind" required'),
        advice: result.failure.why?.includes(
          'To give "kind" values you choose, plan the change with --backfill Task.kind, as the steps to take describe.',
        ),
      }).toEqual({ required: true, advice: true });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe("MongoMigrationRunner, --backfill advice for a model's first discriminator", () => {
  it(
    "names --backfill for the discriminator only, and says how to give a new variant's required field its value",
    async () => {
      const plainTask = {
        bsonType: 'object',
        required: ['_id', 'title'],
        properties: { _id: { bsonType: 'objectId' }, title: { bsonType: 'string' } },
      };
      const tasks = {
        ...plainTask,
        required: ['_id', 'title', 'type'],
        properties: { ...plainTask.properties, type: { bsonType: 'string' } },
        oneOf: [
          {
            required: ['type', 'severity'],
            properties: { type: { enum: ['bug'] }, severity: { bsonType: 'string' } },
          },
          { required: ['type'], properties: { type: { enum: ['epic'] } } },
        ],
      };
      await live.db().createCollection('tasks', { validator: { $jsonSchema: plainTask } });
      await live
        .db()
        .collection('tasks')
        .insertOne({ _id: new ObjectId('65f000000000000000000001'), title: 'a' });
      const destination = contract(
        'dest',
        {
          Task: {
            collection: 'tasks',
            fields: ['_id', 'title', 'type'],
            variants: { Bug: 'bug', Epic: 'epic' },
          },
          Bug: { collection: 'tasks', fields: ['severity'], base: 'Task' },
          Epic: { collection: 'tasks', fields: [], base: 'Task' },
        },
        { tasks: new MongoCollection({}) },
      );

      const result = await live.run(
        [
          collMod(
            'tasks',
            { validator: { $jsonSchema: tasks } },
            { id: 'validator.tasks.update', checkDocuments: true },
          ),
        ],
        destination,
      );

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        why: result.failure.why,
        rowsWithoutValue: result.failure.meta.rowsWithoutValue,
      }).toEqual({
        why: [
          'This validator change makes "type" required. It has _id ObjectId("65f000000000000000000001"). That document has no "type".',
          `Find them all with db.getCollection("tasks").find(${JSON.stringify({ $nor: [{ $jsonSchema: tasks }] })}) in mongosh.`,
          'To give "type" values you choose, plan the change with --backfill Task.type, as the steps to take describe.',
          'The update you write for --backfill Task.type can also set "severity" in the documents it gives value "bug", such as { $set: { type: "bug", severity: <value> } }.',
          'Or keep "severity" optional until a later change, which can make it required with --backfill Bug.severity.',
          'The old validator may reject a document changed to the new shape, so the update that fixes one can skip document validation: change them in mongosh with an update command that sets bypassDocumentValidation: true, such as db.runCommand({ update: "tasks", updates: [{ q: { _id: <id> }, u: { $set: { <field>: <value> } } }], bypassDocumentValidation: true }). This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The failed apply changed nothing.',
        ].join(' '),
        rowsWithoutValue: [
          {
            field: { kind: 'field', namespaceId: 'unbound', model: 'Task', field: 'type' },
            reason: 'newField',
            rows: 1,
            operationIndex: 0,
          },
        ],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a renamed field that a document never held', () => {
  it(
    'offers no --backfill for the field a rename of the same plan gives its name',
    async () => {
      const users = (name: string) => ({
        bsonType: 'object',
        required: ['_id', name],
        properties: { _id: { bsonType: 'objectId' }, [name]: { bsonType: 'string' } },
      });
      await live.db().createCollection('people', { validator: { $jsonSchema: users('name') } });
      await live.db().collection('people').insertOne({}, { bypassDocumentValidation: true });
      const destination = contract(
        'dest',
        { User: { collection: 'people', fields: ['_id', 'fullName'] } },
        { people: new MongoCollection({}) },
      );

      const result = await live.run(
        [
          renameField('people', 'name', 'fullName'),
          collMod(
            'people',
            { validator: { $jsonSchema: users('fullName') } },
            { id: 'validator.people.update', checkDocuments: true },
          ),
        ],
        destination,
      );

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect({
        named: result.failure.why?.includes('This validator change makes "fullName" required.'),
        backfill: result.failure.why?.includes('--backfill'),
        rowsWithoutValue: result.failure.meta.rowsWithoutValue,
      }).toEqual({ named: true, backfill: false, rowsWithoutValue: undefined });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
