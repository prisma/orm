import { MongoCollection } from '@internal/mongo-contract';
import { collMod } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract } from './runner-statements-fixtures';
import { useUsersDatabase } from './runner-users-fixtures';

const live = useUsersDatabase('runner_document_check_shared_test');

const MAY_BE_REMOVED =
  'It may belong to a model that is no longer in the contract: then delete it, or move it to another collection, instead of changing it.';
const BY_HAND =
  'The old validator may reject a document changed to the new shape, so the update that fixes one can skip document validation: change them in mongosh with an update command that sets bypassDocumentValidation: true, such as db.runCommand({ update: "items", updates: [{ q: { _id: <id> }, u: { $set: { <field>: <value> } } }], bypassDocumentValidation: true }).';
const RUN_AGAIN =
  'This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The failed apply changed nothing.';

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
    'says that it has no reason, and keeps the _id and the query, when the document is too large to read with its types',
    async () => {
      const list = closed({ list: { bsonType: 'array', items: { bsonType: 'string' } } }, ['list']);

      const why = await whyOf(closed({}, []), list, {
        list: Array.from({ length: 600_000 }, (_, index) => index + 0.5),
      });

      expect(why).toMatch(
        /^It has _id ObjectId\("[0-9a-f]{24}"\)\. Prisma could not read that document, so it cannot say why it does not fit\. Find them all with /,
      );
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
        deeperWithUnknown.includes('If nobody needs the values'),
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
