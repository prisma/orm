import { MongoCollection } from '@internal/mongo-contract';
import { collMod } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract } from './runner-statements-fixtures';
import { useUsersDatabase } from './runner-users-fixtures';

const live = useUsersDatabase('runner_document_check_shared_test');

const MAY_BE_REMOVED =
  'It may belong to a model that is no longer in the contract: then delete it, or move it to another collection, instead of changing it.';
const MAY_STILL_BE_REMOVED =
  'That document may also belong to a model that is no longer in the contract: then delete it, or move it to another collection, instead of changing it.';
const REMOVE_NOTE =
  'db.runCommand({ update: "items", updates: [{ q: { "note": { $exists: true } }, u: { $unset: { "note": "" } }, multi: true }], bypassDocumentValidation: true }).';
const BY_HAND =
  'The old validator may reject a document changed to the new shape, so the update that fixes one can skip document validation: change them in mongosh with an update command that sets bypassDocumentValidation: true, such as db.runCommand({ update: "items", updates: [{ q: { _id: <id> }, u: { $set: { <field>: <value> } } }], bypassDocumentValidation: true }).';
const RUN_AGAIN =
  'This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The failed apply changed nothing.';

function onlyFrom(field: string): string {
  return `If the values of "${field}" can go, remove them only from the documents of the same model as the document above, because other documents of the collection may need theirs.`;
}

function renameWith(owner = '<Model>', which = 'it was renamed'): string {
  return `If ${which}, keep the values: plan the change with prisma db update --rename ${owner}.<old field>:${owner}.<new field>. When Prisma has no copy of the contract the database is at, that command says how to store it.`;
}

/** The message with the document's `_id` and the query, which repeats the validator, left out. */
function withoutIdAndQuery(why: string): string {
  return why
    .replace(/ObjectId\("[0-9a-f]{24}"\)/, '<id>')
    .replace(/Find them all with .*?\) in mongosh\./, 'Find them all with <query>.');
}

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
    directory?: { readonly dirName: string },
  ) => {
    await live.db().createCollection('items', { validator: { $jsonSchema: before } });
    await live
      .db()
      .collection('items')
      .insertOne({ ...document }, { bypassDocumentValidation: true });
    const result = await live.run(
      [changeItems(after)],
      contract('dest', models, { items: new MongoCollection({}) }),
      directory,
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

      expect(withoutIdAndQuery(why)).toBe(
        [
          'It has _id <id>. That document has "note", a field the new validator does not name.',
          `No kind of document in the new validator has "note". If its values can go, remove them from every document of the collection, in mongosh: ${REMOVE_NOTE}`,
          renameWith(),
          MAY_STILL_BE_REMOVED,
          'Find them all with <query>.',
          RUN_AGAIN,
        ].join(' '),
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
    "offers no removal and no rename for a removed model's document, which would not fit without the field either",
    async () => {
      const member = closed({ name: STRING, level: { bsonType: 'int' } }, ['name', 'level']);
      const ticket = closed({ title: STRING, level: STRING }, ['title', 'level']);

      const why = await whyOf(
        { bsonType: 'object', anyOf: [member, ticket] },
        { bsonType: 'object', anyOf: [member] },
        { title: 'Fix it', level: '7' },
      );

      expect(withoutIdAndQuery(why)).toBe(
        [
          'It has _id <id>. That document has no "name", holds a value of type string in "level", which the new validator does not allow there, and has "title", a field the new validator does not name.',
          MAY_BE_REMOVED,
          'Find them all with <query>.',
          BY_HAND,
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'gives no command that would remove a field from documents of another model that has it',
    async () => {
      const member = closed({ name: STRING, level: STRING }, ['name', 'level']);

      const why = await whyOf(
        {
          bsonType: 'object',
          anyOf: [member, closed({ title: STRING, level: STRING }, ['title', 'level'])],
        },
        { bsonType: 'object', anyOf: [member, closed({ title: STRING }, ['title'])] },
        { title: 'Fix it', level: '7' },
      );

      expect(withoutIdAndQuery(why)).toBe(
        [
          'It has _id <id>. That document has "level", a field the new validator does not name.',
          onlyFrom('level'),
          renameWith(),
          MAY_STILL_BE_REMOVED,
          'Find them all with <query>.',
          BY_HAND,
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names the value object in the rename for a field lost inside one',
    async () => {
      const home = (...fields: readonly string[]) =>
        closed(
          {
            home: {
              bsonType: 'object',
              properties: Object.fromEntries(fields.map((field) => [field, STRING])),
              additionalProperties: false,
            },
          },
          ['home'],
        );

      const why = await whyOf(home('city', 'zip'), home('city'), {
        home: { city: 'Oslo', zip: '0150' },
      });

      expect(withoutIdAndQuery(why)).toBe(
        [
          'This validator change changes what "home" accepts. It has _id <id>. That document has "home.zip", a field the new validator does not name.',
          onlyFrom('home.zip'),
          renameWith('<ValueObject>'),
          'Find them all with <query>.',
          BY_HAND,
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'gives a command for the field no other model has, and none for the one another model has',
    async () => {
      const member = closed({ name: STRING, level: STRING }, ['name', 'level']);
      const ticket = (...fields: readonly string[]) =>
        closed(Object.fromEntries(fields.map((field) => [field, STRING])), ['title']);

      const why = await whyOf(
        { bsonType: 'object', anyOf: [member, ticket('title', 'subject', 'level', 'note')] },
        { bsonType: 'object', anyOf: [member, ticket('title', 'subject')] },
        { title: 'Fix it', subject: 'Login', level: '7', note: 'n' },
      );

      expect(withoutIdAndQuery(why)).toBe(
        [
          'It has _id <id>. That document has "level", a field the new validator does not name, and has "note", a field the new validator does not name.',
          `No kind of document in the new validator has "note". If its values can go, remove them from every document of the collection, in mongosh: ${REMOVE_NOTE}`,
          onlyFrom('level'),
          renameWith('<Model>', 'one was renamed'),
          MAY_STILL_BE_REMOVED,
          'Find them all with <query>.',
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'gives no command that would remove a field from documents of a removed model',
    async () => {
      const ticket = (...fields: readonly string[]) =>
        closed(Object.fromEntries(fields.map((field) => [field, STRING])), fields);

      const why = await whyOf(
        { bsonType: 'object', anyOf: [ticket('at', 'note'), ticket('title', 'note')] },
        { bsonType: 'object', anyOf: [ticket('title')] },
        { title: 'Fix it', note: 'n' },
      );

      expect(withoutIdAndQuery(why)).toBe(
        [
          'It has _id <id>. That document has "note", a field the new validator does not name.',
          onlyFrom('note'),
          renameWith(),
          MAY_STILL_BE_REMOVED,
          'Find them all with <query>.',
          BY_HAND,
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'gives no command that would remove a field from documents of a removed variant',
    async () => {
      const tasks = (variants: readonly string[], ...fields: readonly string[]) => {
        const base = {
          ...ID,
          type: STRING,
          ...Object.fromEntries(fields.map((field) => [field, STRING])),
        };
        return {
          bsonType: 'object',
          required: ['_id', 'type', ...fields],
          properties: base,
          oneOf: variants.map((variant) => ({
            required: ['type'],
            properties: { ...base, type: { enum: [variant] } },
            additionalProperties: false,
          })),
        };
      };

      const why = await whyOf(tasks(['bug', 'story'], 'title', 'note'), tasks(['story'], 'title'), {
        type: 'story',
        title: 'Fix it',
        note: 'n',
      });

      expect(withoutIdAndQuery(why)).toBe(
        [
          'It has _id <id>. That document has "note", a field the new validator does not name.',
          onlyFrom('note'),
          renameWith(),
          'Find them all with <query>.',
          BY_HAND,
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    "names migration plan and a dataTransform when the change is an application's migration",
    async () => {
      const why = await whyOf(
        closed({ title: STRING, note: STRING }, ['title']),
        closed({ title: STRING }, ['title']),
        { title: 'Fix it', note: 'n' },
        {},
        { dirName: '20261201T0000_plan' },
      );

      expect(withoutIdAndQuery(why)).toBe(
        [
          'It has _id <id>. That document has "note", a field the new validator does not name.',
          `No kind of document in the new validator has "note". If its values can go, remove them from every document of the collection, with a dataTransform in the migration's migration.ts, or in mongosh: ${REMOVE_NOTE}`,
          'If it was renamed, and no other database has applied this migration, keep the values: copy any code you wrote in the migration.ts of 20261201T0000_plan; then delete that directory; then plan the change again with prisma migration plan --from origin --rename <Model>.<old field>:<Model>.<new field>, adding any other statements you planned it with.',
          'Find them all with <query>.',
          "You can instead apply the validator over them: set checkDocuments to false on this operation in the migration's migration.ts; then run that migration.ts with node; then run the command again.",
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'offers no removal when the document may be of two models, which need different fields removed',
    async () => {
      const either = {
        bsonType: 'object',
        anyOf: [closed({ text: STRING }, ['text']), closed({ title: STRING }, ['title'])],
      };

      const why = await whyOf(closed({ text: STRING, title: STRING }, []), either, {
        text: 'x',
        title: 'y',
      });

      expect(why).toContain('Read as one of them, it has "title", a field');
      expect(why).not.toMatch(/can go|--rename/);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'separates two reasons with a comma when the first has one',
    async () => {
      const typed = (type: string) => closed({ type: { enum: [type] } }, ['type']);

      const why = await whyOf(typed('bug'), typed('story'), { type: 'bug', city: 'Oslo' });

      expect(why).toContain(
        'That document holds "bug" in "type", a value the new validator does not allow there, and has "city", a field the new validator does not name.',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'prints a value that JSON cannot hold as mongosh takes it',
    async () => {
      const at = { enum: [new Date('2026-01-01T00:00:00Z')] };

      const why = await whyOf(closed({ at: {} }, []), closed({ at }, ['at']), {
        at: new Date('2027-01-01T00:00:00Z'),
      });

      expect(why).toContain(
        'That document holds ISODate("2027-01-01T00:00:00.000Z") in "at", a value the new validator does not allow there.',
      );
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
      await live.db().dropCollection('items');
      const deeperWithUnknown = await whyOf(closed({}, []), schema(7), { n: stored(7, 5), x: 1 });

      expect([
        reachable.includes('holds a value of type int in "n.n.n.n.n.n"'),
        deeper.includes(
          'The reason lies deeper in that document than Prisma reads, in "n.n.n.n.n.n".',
        ),
        deeperWithUnknown.includes('has "x", a field the new validator does not name'),
        deeperWithUnknown.includes('If its values can go'),
      ]).toEqual([true, true, true, false]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'tells the BSON types of numbers apart, inside lists too, and compares whole values with an enum',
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

      expect(why.match(/That document .*?\. /)?.[0]).toBe(
        'That document holds a value of type int in "lines.qty", which the new validator does not allow there, has no "lines.qty", and holds a value of type int in "total", which the new validator does not allow there. ',
      );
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
