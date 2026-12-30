import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import { createCollection, setValidation } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { useStatementsDatabase } from './runner-statements-fixtures';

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
        : {
            code: result.failure.code,
            message: result.failure.message,
            why: result.failure.why,
            steps: result.failure.nextActions?.map(({ label }) => label),
          },
      members: await membersOptions(),
    }).toEqual({
      failure: {
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Op collection.members.create stopped: collection members already exists without the options this migration creates it with',
        why: expect.stringMatching(
          /^The database has collection members without options, and this migration creates it with the options \{"validator":.* The next run starts at the first op of this migration; .* The failed apply changed nothing\.$/,
        ),
        steps: [
          'If members holds nothing you need, drop it, and run the command again',
          expect.stringMatching(
            /^If members holds documents you need, give it the options .* its validator among them/,
          ),
        ],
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
      message: 'Op collection.members.create stopped: members already exists in the database',
      why: 'This command planned to create collection members, because the database had none when it was read. Another program has created it since. Run the command again, which plans from what the database has now; operations that already ran are skipped. The failed apply changed nothing.',
    });
  });
});
