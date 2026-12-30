import { MongoCollection } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { collMod, renameField, renameStoredKey } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract } from './runner-statements-fixtures';
import { useUsersDatabase } from './runner-users-fixtures';

const live = useUsersDatabase('runner_unknown_fields_test');

type Schema = Record<string, unknown>;
type Models = Parameters<typeof contract>[1];
type Directory = { readonly dirName: string; readonly spaceId?: string };

const STRING = { bsonType: 'string' };
const DIRECTORY: Directory = { dirName: '20261201T0000_plan' };
const FILE = 'migrations/app/20261201T0000_plan/migration.ts';
const MIGRATION_MODULE = '@prisma/orm-mongo/migration';

const KEEP = 'If the values were stored under an old name, the next steps say how to keep them.';
const MAY_BE_REMOVED =
  'That document may also belong to a model that is no longer in the contract: then delete it, or move it to another collection, instead of changing it.';
const END = [
  'Find them all with <query>.',
  'An update that removes them has to set bypassDocumentValidation: true, because the old validator may refuse it.',
  'This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The database is recorded at contract origin, so the next run starts at migration "20261201T0000_plan" again. The failed apply changed nothing.',
];

function closed(properties: Record<string, object>, required = Object.keys(properties)) {
  return {
    bsonType: 'object',
    required: ['_id', ...required],
    properties: { _id: { bsonType: 'objectId' }, ...properties },
    additionalProperties: false,
  };
}

const stringFields = (fields: readonly string[]) =>
  Object.fromEntries(fields.map((field) => [field, STRING]));
const strings = (...fields: readonly string[]) => closed(stringFields(fields));
const place = (...fields: readonly string[]) => ({
  bsonType: 'object',
  properties: stringFields(fields),
  additionalProperties: false,
});
const anyOf = (...models: readonly object[]) => ({ bsonType: 'object', anyOf: models });

const changeItems = (jsonSchema: Schema) =>
  collMod(
    'items',
    { validator: { $jsonSchema: jsonSchema } },
    { id: 'validator.items.update', checkDocuments: true },
  );

/** Runs `rewrites` and then the change of the validator to `after`. */
const run = (
  rewrites: readonly AnyMongoMigrationOperation[],
  after: Schema,
  models: Models = {},
  directory?: Directory,
) => {
  const validator = {
    jsonSchema: after,
    validationLevel: 'strict' as const,
    validationAction: 'error' as const,
  };
  return live.run(
    [...rewrites, changeItems(after)],
    contract('dest', models, { items: new MongoCollection({ validator }) }),
    directory,
  );
};

async function store(before: Schema, documents: readonly Record<string, unknown>[]) {
  await live.db().createCollection('items', { validator: { $jsonSchema: before } });
  await live
    .db()
    .collection('items')
    .insertMany(
      documents.map((document) => ({ ...document })),
      { bypassDocumentValidation: true },
    );
}

const stored = () =>
  live
    .db()
    .collection('items')
    .find({}, { projection: { _id: 0 } })
    .toArray();

/** What the error says, with the document's `_id` and the query, which repeats the validator, left out, and its steps. */
async function errorOf(
  before: Schema,
  after: Schema,
  document: Record<string, unknown>,
  models: Models = {},
  directory?: Directory,
) {
  await store(before, [document]);
  const result = await run([], after, models, directory);
  if (result.ok) throw new Error('Expected the validator change to stop at its document check');
  const { why = '', nextActions } = result.failure;
  return {
    why: why
      .replace(/ObjectId\("[0-9a-f]{24}"\)/, '<id>')
      .replace(/Find them all with .*?\) in mongosh\./, 'Find them all with <query>.'),
    nextActions,
  };
}

/** The same, for a test that looks at several errors. */
async function errorOnce(...input: Parameters<typeof errorOf>) {
  const error = await errorOf(...input);
  await live.db().dropCollection('items');
  return error;
}

describe('MongoMigrationRunner, a document that only fields unknown to the new validator keep from fitting', () => {
  it(
    'says for a migration on disk how to put the rename into it, and prints no command that deletes',
    async () => {
      const error = await errorOf(
        strings('title', 'text'),
        closed({ headline: STRING, text: STRING }, ['text']),
        { title: 'a', text: 'b' },
        { Post: { collection: 'items', fields: ['_id', 'headline', 'text'] } },
        DIRECTORY,
      );

      expect(error).toEqual({
        why: [
          'It has _id <id>. That document has "title", a field the new validator does not name.',
          KEEP,
          'If nobody needs the values of "title", remove them from the documents of collection "items".',
          ...END,
        ].join(' '),
        nextActions: [
          {
            kind: 'edit-file',
            label: `If "title" was renamed, add renameField("items", "title", "<new name>") to the operations in ${FILE}, directly before the collMod( of collection "items", and add renameField to the import from "${MIGRATION_MODULE}". All names are those stored in the database`,
          },
          {
            kind: 'run-command',
            label:
              'When you have added it, run the file, which writes its ops.json; until then, the same error comes back',
            command: `node ${FILE}`,
          },
          { kind: 'user-choice', label: 'When the file has run, run the command again' },
        ],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'keeps every value when the printed line stands before the validator change',
    async () => {
      const after = closed({ headline: STRING, text: STRING }, ['text']);
      await store(strings('title', 'text'), [{ title: 'a', text: 'b' }, { text: 'c' }]);

      const result = await run([renameField('items', 'title', 'headline')], after, {}, DIRECTORY);

      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [{ headline: 'a', text: 'b' }, { text: 'c' }],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'asks for a filter, and prints no line without one, when another model has a field of that name',
    async () => {
      const page = strings('path', 'title');
      const after = anyOf(page, closed({ headline: STRING, text: STRING }, ['text']));
      const { why, nextActions } = await errorOf(
        anyOf(page, strings('text', 'title')),
        after,
        { title: 'a', text: 'b' },
        {
          Page: { collection: 'items', fields: ['_id', 'path', 'title'] },
          Post: { collection: 'items', fields: ['_id', 'headline', 'text'] },
        },
        DIRECTORY,
      );

      expect({ why, edit: nextActions?.[0]?.label }).toEqual({
        why: [
          'It has _id <id>. Read as "Post", it has "title", a field the new validator does not name.',
          KEEP,
          'If nobody needs the values of "title", remove them only from the documents of model "Post", because other documents of the collection may need theirs.',
          MAY_BE_REMOVED,
          ...END,
        ].join(' '),
        edit: `If "title" was renamed, add renameField("items", "title", "<new name>", { filter: <filter> }) to the operations in ${FILE}, directly before the collMod( of collection "items", and add renameField to the import from "${MIGRATION_MODULE}". All names are those stored in the database. For <filter>, write one that selects only the documents of model "Post": other documents of the collection may need their "title", and a rename without a filter changes those too`,
      });

      await live.db().collection('items').insertOne({ path: '/', title: 'p' });
      const filter = { path: { $exists: false } };
      const result = await run(
        [renameField('items', 'title', 'headline', { filter })],
        after,
        {},
        DIRECTORY,
      );
      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [
          { headline: 'a', text: 'b' },
          { path: '/', title: 'p' },
        ],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'asks for a filter when a removed model or variant had the field',
    async () => {
      const tasks = (variants: readonly string[], ...fields: readonly string[]) => {
        const { properties } = strings('type', ...fields);
        return {
          bsonType: 'object',
          required: ['_id', 'type', ...fields],
          properties,
          oneOf: variants.map((variant) => ({
            required: ['type'],
            properties: { ...properties, type: { enum: [variant] } },
            additionalProperties: false,
          })),
        };
      };
      const lineOf = async (before: Schema, after: Schema, document: Record<string, unknown>) => {
        const { nextActions } = await errorOnce(before, after, document, {}, DIRECTORY);
        return nextActions?.[0]?.label.match(/renameField\([^)]*\)/)?.[0];
      };
      const withFilter = 'renameField("items", "note", "<new name>", { filter: <filter> })';
      const ticket = { title: 'a', note: 'n' };

      expect({
        model: await lineOf(
          anyOf(strings('at', 'note'), strings('title', 'note')),
          anyOf(strings('title')),
          ticket,
        ),
        variant: await lineOf(tasks(['bug', 'story'], 'title', 'note'), tasks(['story'], 'title'), {
          ...ticket,
          type: 'story',
        }),
        neither: await lineOf(
          anyOf(strings('at'), strings('title', 'note')),
          anyOf(strings('at'), strings('title')),
          ticket,
        ),
      }).toEqual({
        model: withFilter,
        variant: withFilter,
        neither: 'renameField("items", "note", "<new name>")',
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'gives the line for a field of a value object, also inside a list, and it works as printed',
    async () => {
      const schema = (street: string) =>
        closed({ home: place('city', street), stops: { bsonType: 'array', items: place(street) } });

      const { nextActions } = await errorOf(
        schema('street'),
        schema('road'),
        { home: { city: 'Oslo', street: 'a' }, stops: [{}, { street: 'b' }] },
        {},
        DIRECTORY,
      );

      expect(nextActions?.[0]?.label).toBe(
        `For each of "home.street" and "stops.street" that was renamed, add renameStoredKey({ collection: "items", field: "home", path: "$.street", to: "<new name>" }) and renameStoredKey({ collection: "items", field: "stops", path: "$[*].street", to: "<new name>" }) to the operations in ${FILE}, directly before the collMod( of collection "items", and add renameStoredKey to the import from "${MIGRATION_MODULE}". All names are those stored in the database`,
      );
      const result = await run(
        [
          renameStoredKey({ collection: 'items', field: 'home', path: '$.street', to: 'road' }),
          renameStoredKey({ collection: 'items', field: 'stops', path: '$[*].street', to: 'road' }),
        ],
        schema('road'),
        {},
        DIRECTORY,
      );
      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [{ home: { city: 'Oslo', road: 'a' }, stops: [{}, { road: 'b' }] }],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names --rename under db update, with the model when it is known',
    async () => {
      const step = (name: string, owner: string) => [
        {
          kind: 'user-choice',
          label: `If "${name}" was renamed, run the command again with --rename ${owner}.<old field>:${owner}.<new field>. These are the names of the fields in the contract; "${name}" is the name stored in the database. When Prisma has no saved copy of the contract the database is at, the command says how to save it`,
        },
      ];
      const ticket = { title: 'a', note: 'n' };
      const errors = [
        await errorOnce(strings('title', 'note'), strings('title'), ticket, {
          Post: { collection: 'items', fields: ['_id', 'title'] },
        }),
        await errorOnce(strings('title', 'note'), strings('title'), ticket),
        await errorOnce(closed({ home: place('city', 'zip') }), closed({ home: place('city') }), {
          home: { city: 'Oslo', zip: '0150' },
        }),
      ];

      expect(errors.map(({ nextActions }) => nextActions)).toEqual([
        step('note', 'Post'),
        step('note', '<Model>'),
        step('home.zip', '<ValueObject>'),
      ]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    "gives no rename for an extension's migration, for a document with another problem, or for one of two kinds",
    async () => {
      const errors = {
        extension: await errorOnce(
          strings('title', 'note'),
          strings('title'),
          { title: 'a', note: 'n' },
          {},
          { ...DIRECTORY, spaceId: 'audit' },
        ),
        anotherProblem: await errorOnce(
          strings('title'),
          strings('headline'),
          { title: 'a' },
          {},
          DIRECTORY,
        ),
        twoKinds: await errorOnce(
          closed({ text: STRING, title: STRING }, []),
          anyOf(strings('text'), strings('title')),
          { text: 'x', title: 'y' },
          {},
          DIRECTORY,
        ),
      };

      expect(
        Object.values(errors).map(({ why, nextActions }) => ({
          nextActions,
          keep: why.includes(KEEP),
          canGo: why.includes('If nobody needs'),
        })),
      ).toEqual([
        { nextActions: undefined, keep: false, canGo: true },
        { nextActions: undefined, keep: false, canGo: false },
        { nextActions: undefined, keep: false, canGo: false },
      ]);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
