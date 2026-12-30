import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoAdapterControl from '@internal/adapter-mongo/control';
import mongoDriverControl from '@internal/driver-mongo/control';
import { contractToMongoSchemaIR, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import { createMongoControlClient } from '@internal/mongo/control';
import mongo from '@internal/mongo/runtime';
import type {
  AnyMongoTypeMaps,
  MongoContract,
  MongoContractWithTypeMaps,
} from '@internal/mongo-contract';
import { deriveContractValidators } from '@internal/mongo-contract/test';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';

const stack = createControlStack({
  family: mongoFamilyDescriptor,
  target: mongoTargetDescriptor,
  adapter: mongoAdapterControl,
  driver: mongoDriverControl,
  extensions: [],
});
const family = mongoFamilyDescriptor.create(stack);

function stored(name: string, file: string): unknown {
  return JSON.parse(readFileSync(new URL(`./8.0.1/${name}/${file}`, import.meta.url), 'utf8'));
}

async function operationsBetween(from: MongoContract | null, to: MongoContract): Promise<unknown> {
  const planner = mongoTargetDescriptor.migrations.createPlanner(mongoAdapterControl.create(stack));
  const result = planner.plan({
    contract: to,
    schema: contractToMongoSchemaIR(from),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: from,
    origin: from === null ? null : { storageHash: from.storage.storageHash },
    statements: [],
    frameworkComponents: [mongoTargetDescriptor, mongoAdapterControl, mongoDriverControl],
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result));
  return JSON.parse(JSON.stringify(await Promise.all(result.plan.operations)));
}

const _id = '000000000000000000000001';

const cases = [
  {
    name: 'self-embedding',
    root: 'nodes',
    row: { _id, label: 'a', children: [{ label: 'b', children: [{ label: 'c' }] }] },
  },
  {
    name: 'embedding-each-other',
    root: 'folders',
    row: { _id, name: 'a', files: [{ title: 'b', folder: { name: 'c' } }] },
  },
  {
    name: 'embedded-with-own-collection',
    root: 'posts',
    row: { _id, title: 'a', author: { _id: new ObjectId('000000000000000000000002'), email: 'b' } },
  },
  {
    name: 'variant-embed-clash',
    root: 'tasks',
    row: { _id, kind: 'bug', severity: 'high', notes: [{ text: 'a' }] },
  },
  {
    name: 'variant-embed',
    root: 'tasks',
    row: { _id, kind: 'bug', severity: 'high' },
    storedOnly: { bug_reports: [{ trace: 'a' }] },
  },
  {
    name: 'embedded-without-owner',
    root: 'posts',
    row: { _id, title: 'a', comments: [{ text: 'b' }] },
  },
  {
    name: 'owned-with-collection',
    root: 'posts',
    row: { _id, title: 'a' },
  },
  {
    name: 'reference-to-owned',
    root: 'posts',
    row: { _id, title: 'a' },
  },
  {
    name: 'root-without-collection',
    root: 'posts',
    row: { _id, title: 'a' },
  },
];

interface AnyRoot {
  all(): { toArray(): Promise<unknown[]> };
  create(row: object): Promise<unknown>;
}

describe.each(cases)('a contract 8.0.1 stored: $name', ({ name, root, row, storedOnly }) => {
  const read = (file: string) => family.deserializeContract(stored(name, file)) as MongoContract;

  it('is planned from an empty database as 8.0.1 planned it', async () => {
    expect(await operationsBetween(null, read('contract.json'))).toEqual(
      stored(name, 'migrations/app/init/ops.json'),
    );
  });

  it('is planned to the next contract as 8.0.1 planned it', async () => {
    expect(await operationsBetween(read('contract.json'), read('next/contract.json'))).toEqual(
      stored(name, 'migrations/app/add-note/ops.json'),
    );
  });

  it('has the validators 8.0.1 gave its collections', () => {
    const contract = read('contract.json');
    const validators = deriveContractValidators(contract, {
      codecLookup: stack.codecLookup,
      dataTypeLookup: stack.dataTypes.lookup,
    });
    const collections = Object.values(contract.storage.namespaces).flatMap((namespace) =>
      Object.entries(namespace.entries.collection ?? {}),
    );

    expect(validators).toEqual(
      Object.fromEntries(collections.map(([collection, { validator }]) => [collection, validator])),
    );
  });

  it(
    'is applied to a database, and a client reads a document that fits it',
    () =>
      withMongoPort<MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>>(
        { contractJson: stored(name, 'contract.json') },
        async ({ db, mongoDb }) => {
          await mongoDb
            .collection(root)
            .insertOne({ ...row, ...storedOnly, _id: new ObjectId(_id) });
          const roots = db as unknown as Record<string, AnyRoot>;
          expect(await roots[root]?.all().toArray()).toEqual([row]);
        },
      ),
    timeouts.spinUpMongoMemoryServer,
  );
});

it(
  'keeps the documents of a root without a collection when the model gets the collection of its name',
  () =>
    withMongoPort<MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>>(
      { contractJson: stored('root-without-collection', 'contract.json') },
      async ({ db, mongoDb, connectionUri }) => {
        const { posts, comments } = db as unknown as Record<'posts' | 'comments', AnyRoot>;
        const comment = { _id: '000000000000000000000002', postId: _id, text: 'b' };
        await posts.create({ _id, title: 'a' });
        await comments.create(comment);
        expect(await mongoDb.collection('Comment').countDocuments()).toBe(1);

        const id = field.scalar(type.ObjectId());
        const text = field.scalar(type.String());
        const contract = defineContract({}, () => ({
          models: {
            Post: model('Post', {
              collection: 'posts',
              fields: { _id: id, title: text },
              relations: { comments: rel.hasMany('Comment', { from: '_id', to: 'postId' }) },
            }),
            Comment: model('Comment', {
              collection: 'Comment',
              fields: { _id: id, postId: id, text },
            }),
          },
          roots: { posts: 'Post', comments: 'Comment' },
        }));
        const control = createMongoControlClient({ connection: connectionUri });
        try {
          const updated = await control.dbUpdate({
            contract,
            mode: 'apply',
            migrationsDir: fileURLToPath(new URL('./no-migrations', import.meta.url)),
            invocation: { cwd: process.cwd(), configPath: undefined, dbGiven: false },
            answerQuestions: async () => [],
          });
          expect(updated.ok).toBe(true);
        } finally {
          await control.close();
        }

        const [collection] = await mongoDb.listCollections({ name: 'Comment' }).toArray();
        expect(collection).toHaveProperty('options.validator.$jsonSchema');
        const client = mongo({ contract, url: connectionUri });
        try {
          expect(await client.orm.comments.all().toArray()).toEqual([comment]);
          expect(await client.orm.posts.include('comments').all().toArray()).toEqual([
            { _id, title: 'a', comments: [comment] },
          ]);
        } finally {
          await client.close();
        }
      },
    ),
  timeouts.spinUpMongoMemoryServer,
);
