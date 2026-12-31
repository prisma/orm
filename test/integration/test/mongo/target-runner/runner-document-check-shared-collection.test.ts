import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { MongoCollection } from '@internal/mongo-contract';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const live = useStatementsDatabase('runner_document_check_shared_test');

const RENAME_TITLE =
  'If "title" is the old name of a field, rename it in these documents too, or its values are not kept: only in documents of that field\'s model, and only in those without a field of the new name, because a rename overwrites it.';
const MAY_BE_REMOVED =
  'If that document is of a model that was removed from the contract, and not only renamed, do not change it: move it to another collection, or delete it if nobody needs it.';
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

const STRING = { bsonType: 'string' };
const INT = { bsonType: 'int' };
type Properties = Readonly<Record<string, object>>;

/** An object that requires all of its fields. */
const all = (properties: Properties) => ({
  bsonType: 'object',
  required: Object.keys(properties),
  properties,
  additionalProperties: false,
});

function items(storageHash: string, models: Readonly<Record<string, Properties>>) {
  const schemas = Object.keys(models)
    .sort()
    .map((name) => all({ _id: { bsonType: 'objectId' }, ...models[name] }));
  return contract(
    storageHash,
    Object.fromEntries(
      Object.entries(models).map(([name, properties]) => [
        name,
        { collection: 'items', fields: ['_id', ...Object.keys(properties)] },
      ]),
    ),
    {
      items: new MongoCollection({
        validator: {
          jsonSchema: { bsonType: 'object', anyOf: schemas },
          validationLevel: 'strict',
          validationAction: 'error',
        },
      }),
    },
  );
}

/** What the error says when `db update` stops at `document`, which one of the models `before` stored. */
async function whyOf(
  before: Readonly<Record<string, Properties>>,
  after: Readonly<Record<string, Properties>>,
  document: Record<string, unknown>,
  options: { readonly savedContract?: boolean; readonly policies?: DatabasePolicies } = {},
) {
  const from = items('from', before);
  const validator = from.storage.namespaces['unbound']?.entries.collection?.['items']?.validator;
  await live.db().createCollection('items', { validator: { $jsonSchema: validator?.jsonSchema } });
  await live
    .db()
    .collection('items')
    .insertOne({ ...document });
  const { result } = await live.planAndRun(from, items('to', after), [], [mongoTargetDescriptor], {
    initSignature: true,
    withoutOriginContract: options.savedContract !== true,
    ...(options.policies === undefined ? {} : { policies: options.policies }),
  });
  if (result.ok) throw new Error('Expected the validator change to stop at its document check');
  return withoutIdAndQuery(result.failure.why ?? '');
}

describe('db update without a saved contract, stopped at a document with a field the new validator does not name', () => {
  const Member = { name: STRING, level: INT };
  const Ticket = { title: STRING, level: STRING };
  const ticket = { title: 'Fix it', level: '7' };

  it(
    'says to keep the values of a renamed field, and what to do with a document of a removed model',
    async () => {
      expect(await whyOf({ Member, Ticket }, { Member }, ticket)).toBe(
        [
          'It has _id <id>. That document has no "name", holds a value of type string in "level", which the new validator does not allow there, and has "title", a field the new validator does not name.',
          'Find them all with <query>.',
          BY_HAND,
          RENAME_TITLE,
          MAY_BE_REMOVED,
          RUN_AGAIN,
        ].join(' '),
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'says to delete no document on a database that forbids the loss of data',
    async () => {
      const why = await whyOf({ Member, Ticket }, { Member }, ticket, {
        policies: {
          ...DEFAULT_DATABASE_POLICIES,
          dataProtection: { ...DEFAULT_DATABASE_POLICIES.dataProtection, dataLoss: 'forbidden' },
        },
      });

      expect(why).toContain(
        `${RENAME_TITLE} If that document is of a model that was removed from the contract, and not only renamed, do not change it: move it to another collection.`,
      );
      expect(why).not.toContain('delete');
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'speaks of neither for a document of a model that the contract still has, though the error reads it as another',
    async () => {
      const why = await whyOf(
        { Note: { text: STRING }, Post: { title: STRING } },
        { Note: { text: STRING }, Post: { title: STRING, a: { enum: ['x'] }, b: { enum: ['x'] } } },
        { title: 'a post' },
      );

      expect({
        readAsNote: why.includes('has no "text"'),
        renamed: why.includes('is the old name'),
        removed: why.includes('removed from the contract'),
      }).toEqual({ readAsNote: true, renamed: false, removed: false });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'speaks of a rename, and of no removed model, when the document has a field that no model has, inside an object too',
    async () => {
      const home = (...fields: readonly string[]) => ({
        home: all(Object.fromEntries(fields.map((field) => [field, STRING]))),
      });

      const why = await whyOf(
        { Member: { ...home('city', 'zip') }, Ticket },
        { Member: { ...home('city') }, Ticket },
        { home: { city: 'Oslo', zip: '1' } },
      );

      expect([
        why.includes('If "home.zip" is the old name of a field'),
        why.includes('removed from the contract'),
      ]).toEqual([true, false]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'speaks of neither with a saved contract, from which the plan asks about a lost field',
    async () => {
      const why = await whyOf({ Member, Ticket }, { Member }, ticket, { savedContract: true });

      expect({
        unknown: why.includes('has "title", a field the new validator does not name'),
        renamed: why.includes('is the old name'),
        removed: why.includes('removed from the contract'),
      }).toEqual({ unknown: true, renamed: false, removed: false });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('the document check when a model is added in the same change', () => {
  it(
    'names what changes in the model the document belongs to, not a field or a key another model newly requires',
    async () => {
      const home = (own: Properties, required: readonly string[]) => ({
        home: { ...all(own), required },
      });
      const task = { home: all({ zip: STRING }) };

      const why = await whyOf(
        {
          Task: { ...task, title: INT },
          User: { ...home({ city: STRING, seen: STRING }, ['city']), email: STRING },
        },
        {
          Audit: { at: STRING },
          Task: { ...task, title: STRING },
          User: { ...home({ city: STRING, seen: STRING }, ['city', 'seen']), email: STRING },
        },
        { home: { zip: '1' }, title: 5 },
      );

      expect(why).toMatch(
        /^This validator change changes what "title" accepts\. It has _id <id>\. That document holds a value of type int in "title", which the new validator does not allow there\. Find/,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
