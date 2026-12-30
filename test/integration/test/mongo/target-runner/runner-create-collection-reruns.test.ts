import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import { createCollection, setValidation } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { useStatementsDatabase } from './runner-statements-fixtures';
import { nextRunText } from './runner-users-fixtures';

const members = {
  bsonType: 'object',
  required: ['name'],
  properties: { _id: {}, name: { bsonType: 'string' } },
  additionalProperties: false,
};
const users = {
  bsonType: 'object',
  required: ['email'],
  properties: { _id: {}, email: { bsonType: 'string' } },
  additionalProperties: false,
};
const createMembers = createCollection('members', {
  validator: { $jsonSchema: members },
  validationLevel: 'strict',
  validationAction: 'error',
});
/** A contract that stores only collections, each with the validator given. */
function validated(
  storageHash: string,
  schemas: Readonly<Record<string, Record<string, unknown>>>,
): MongoContract {
  const collection = Object.fromEntries(
    Object.entries(schemas).map(([name, jsonSchema]) => [
      name,
      new MongoCollection({
        validator: { jsonSchema, validationLevel: 'strict', validationAction: 'error' },
      }),
    ]),
  );
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'p1',
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    roots: {},
    models: {},
    storage: {
      storageHash,
      namespaces: {
        unbound: { id: 'unbound', kind: 'mongo-namespace', entries: { collection } },
      },
    },
  } as unknown as MongoContract;
}

const from = validated('from', {});
const to = validated('to', { users, members });

describe('a migration that creates a collection, run again', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const { db, initSignature, runOperations } = useStatementsDatabase('create_collection_reruns');

  const membersOptions = async () =>
    (await db().listCollections({ name: 'members' }, { nameOnly: false }).toArray())[0]?.options;

  it('skips the creation it already made and finishes after a later operation stopped', async () => {
    await db().collection('users').insertOne({ email: 'a@example.com', stray: true });
    await initSignature(from);
    const operations = [
      createMembers,
      setValidation('users', users, {
        validationLevel: 'strict',
        validationAction: 'error',
        checkDocuments: true,
      }),
    ];
    const first = await runOperations(operations, from, to);
    await db()
      .collection('users')
      .updateMany({}, { $unset: { stray: '' } });
    const second = await runOperations(operations, from, to);
    expect({ first: first.ok, second: second.ok, members: await membersOptions() }).toEqual({
      first: false,
      second: true,
      members: {
        validator: { $jsonSchema: members },
        validationLevel: 'strict',
        validationAction: 'error',
      },
    });
  });

  it('stops at the precheck when the collection was made another way, without the validator', async () => {
    await db().createCollection('members');
    await initSignature(from);
    const result = await runOperations([createMembers], from, to, {
      dirName: '20261201T0000_members',
    });
    expect({
      failure: result.ok
        ? undefined
        : { code: result.failure.code, message: result.failure.message, why: result.failure.why },
      members: await membersOptions(),
    }).toEqual({
      failure: {
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Operation collection.members.create stopped: collection members already exists without the options this migration creates it with',
        why: `If members holds nothing you need, drop it, then run the command again; operations that already ran are skipped. Otherwise give collection members the options the createCollection call of this migration's migration.ts sets, its validator among them; then run the command again, which skips the creation. ${nextRunText('20261201T0000_members', 'from')} The failed apply changed nothing.`,
      },
      members: {},
    });
  });

  it('says to run again, and never to change the collection, when db init or db update planned the create', async () => {
    await db().createCollection('members');
    await initSignature(from);
    const result = await runOperations([createMembers], from, to);
    expect(
      result.ok
        ? undefined
        : { code: result.failure.code, message: result.failure.message, why: result.failure.why },
    ).toEqual({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      message:
        'Operation collection.members.create stopped: members already exists in the database',
      why: 'This command planned to create collection members, because the database had none when it was read. Another program has created it since. Run the command again, which plans from what the database has now; operations that already ran are skipped. If it stops here again, map the model to another collection name in the contract source, and run contract emit first. The failed apply changed nothing.',
    });
  });
});
