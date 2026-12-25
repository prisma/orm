import {
  MongoCollection,
  type MongoCollectionOptionsInput,
  type MongoContract,
} from '@internal/mongo-contract';
import { MongoSchemaCollection, MongoSchemaCollectionOptions } from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { contract, plan, planned } from './mongo-statement-fixtures';

const live = (enabled: boolean) =>
  new MongoSchemaCollection({
    name: 'users',
    options: new MongoSchemaCollectionOptions({ changeStreamPreAndPostImages: { enabled } }),
  });

function usersWith(options?: MongoCollectionOptionsInput): MongoContract {
  const base = contract('users', { User: { collection: 'users', fields: ['_id'] } }, { users: {} });
  return {
    ...base,
    storage: {
      ...base.storage,
      namespaces: {
        unbound: {
          id: 'unbound',
          entries: {
            collection: {
              users: new MongoCollection(options === undefined ? {} : { options }),
            },
          },
        },
      },
    },
  } as unknown as MongoContract;
}

const SWITCHED_OFF = 'Switch off change stream images on users';

describe('MongoMigrationPlanner, change stream images that are on in the database', () => {
  it('names the switch-off and warns when the contract does not declare them', () => {
    const result = plan({
      from: null,
      to: usersWith(),
      schema: [live(true)],
      fromDatabase: true,
    });

    expect(planned(result)).toMatchObject({ labels: [SWITCHED_OFF], classes: ['widening'] });
    expect(result).toMatchObject({
      warnings: [
        {
          kind: 'MIGRATION.CHANGE_STREAM_IMAGES_SWITCHED_OFF',
          summary:
            'Change stream images are on for collection "users", and this plan switches them off, because the contract does not declare them',
          why: 'Later changes get no images. A change stream that asks for them with "whenAvailable" then gets null, and one that asks with "required" fails. If a program reads them, they have to stay on. With a TypeScript contract, declare `changeStreamPreAndPostImages: { enabled: true }` in the `collectionOptions` of a model stored in "users", and run `prisma contract emit`. A Prisma schema cannot declare it: change this database with `prisma migration plan` and `prisma db migrate`, which leave the images on, and not with `prisma db update`.',
        },
      ],
    });
  });

  it.each([
    {
      when: 'the contract switches them off itself',
      input: {
        to: usersWith({ changeStreamPreAndPostImages: { enabled: false } }),
        schema: [live(true)],
        fromDatabase: true,
      },
      labels: [SWITCHED_OFF],
    },
    {
      when: 'the contract declares them',
      input: {
        to: usersWith({ changeStreamPreAndPostImages: { enabled: true } }),
        schema: [live(true)],
        fromDatabase: true,
      },
      labels: [],
    },
    {
      when: 'migration plan starts from a contract that declared them',
      input: { to: usersWith(), schema: [live(true)], fromDatabase: false },
      labels: [SWITCHED_OFF],
    },
    {
      when: 'db init leaves them on',
      input: {
        to: usersWith(),
        schema: [live(true)],
        fromDatabase: true,
        policy: { allowedOperationClasses: ['additive' as const] },
      },
      labels: [],
    },
    {
      when: 'they are off already',
      input: { to: usersWith(), schema: [live(false)], fromDatabase: true },
      labels: [SWITCHED_OFF],
    },
  ])('gives no warning when $when', ({ input, labels }) => {
    const result = plan({ from: null, ...input });

    expect(planned(result).labels).toEqual(labels);
    expect(result).not.toHaveProperty('warnings');
  });
});
