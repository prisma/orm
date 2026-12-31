import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { MongoCollection } from '@internal/mongo-contract';
import { collMod } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract } from './runner-statements-fixtures';
import { useUsersDatabase } from './runner-users-fixtures';

const live = useUsersDatabase('runner_document_check_shared_test');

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

describe('MongoMigrationRunner, a document with a field the new validator does not name', () => {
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
    policies?: DatabasePolicies,
  ) => {
    await live.db().createCollection('items', { validator: { $jsonSchema: before } });
    await live
      .db()
      .collection('items')
      .insertOne({ ...document }, { bypassDocumentValidation: true });
    const result = await live.run(
      [changeItems(after)],
      contract('dest', {}, { items: new MongoCollection({}) }),
      undefined,
      policies,
    );
    if (result.ok) throw new Error('Expected the validator change to stop at its document check');
    return result.failure.why ?? '';
  };

  const member = closed({ name: STRING, level: { bsonType: 'int' } }, ['name', 'level']);
  const ticket = closed({ title: STRING, level: STRING }, ['title', 'level']);
  const anyOf = (...models: readonly object[]) => ({ bsonType: 'object', anyOf: models });

  it(
    'says to keep the values of a renamed field, and what to do with a document of a removed model',
    async () => {
      const why = await whyOf(anyOf(member, ticket), anyOf(member), {
        title: 'Fix it',
        level: '7',
      });

      expect(withoutIdAndQuery(why)).toBe(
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
      const why = await whyOf(
        anyOf(member, ticket),
        anyOf(member),
        { title: 'Fix it', level: '7' },
        {
          ...DEFAULT_DATABASE_POLICIES,
          dataProtection: { ...DEFAULT_DATABASE_POLICIES.dataProtection, dataLoss: 'forbidden' },
        },
      );

      expect(why).toContain(
        `${RENAME_TITLE} If that document is of a model that was removed from the contract, and not only renamed, do not change it: move it to another collection.`,
      );
      expect(why).not.toContain('delete');
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'speaks of a removed model only when the document can be of one, and of a rename only when it has such a field',
    async () => {
      const note = closed({ title: STRING, text: STRING }, ['title', 'text']);
      const shorter = closed({ text: STRING }, ['text']);

      const renamed = await whyOf(note, shorter, { title: 'a', text: 'b' });
      await live.db().dropCollection('items');
      const missing = await whyOf(shorter, note, { text: 'b' });

      expect([
        renamed.includes(RENAME_TITLE),
        renamed.includes('removed from the contract'),
        missing.includes('is the old name'),
        missing.includes('removed from the contract'),
      ]).toEqual([true, false, false, false]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names what changes in the model the document belongs to, not a field another model newly requires',
    async () => {
      const user = (required: readonly string[]) =>
        closed({ email: STRING, plan: STRING }, required);
      const task = (title: string) => closed({ title: { bsonType: title } }, ['title']);
      const audit = closed({ at: STRING }, ['at']);

      const why = await whyOf(
        anyOf(task('int'), user(['email'])),
        anyOf(audit, user(['email', 'plan']), task('string')),
        { title: 5 },
      );

      expect(withoutIdAndQuery(why)).toMatch(
        /^This validator change changes what "title" accepts\. It has _id <id>\. That document holds a value of type int in "title", which the new validator does not allow there\. Find/,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
