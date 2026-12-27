import { MongoContractSerializer } from '@internal/family-mongo/ir';
import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../_harness/mongo';

const Pet = model('Pet', {
  collection: 'pets',
  fields: {
    id: field.scalar(type.String()).mongo({ field: '_id' }),
    ownerEmail: field.scalar(type.String()).optional().mongo({ field: 'owner_email' }),
    sitterEmails: field.scalar(type.String()).many({ elementsNullable: true }).optional(),
  },
});

const Profile = model('Profile', {
  collection: 'profiles',
  fields: {
    id: field.scalar(type.String()).mongo({ field: '_id' }),
    ownerId: field.scalar(type.String()).optional(),
    ownerEmail: field.scalar(type.String()).optional(),
    bio: field.scalar(type.String()),
  },
});

const Owner = model('Owner', {
  collection: 'owners',
  fields: {
    id: field.scalar(type.String()).mongo({ field: '_id' }),
    email: field.scalar(type.String()).optional(),
    emails: field.scalar(type.String()).many({ elementsNullable: true }).optional(),
    petIds: field.scalar(type.String()).many().optional(),
  },
  relations: {
    profile: rel.hasOne(Profile, { from: 'id', to: 'ownerId' }),
    emailProfile: rel.hasOne(Profile, { from: 'email', to: 'ownerEmail' }),
    pets: rel.hasMany(Pet, { from: 'email', to: 'ownerEmail' }),
    petsOfEmails: rel.hasMany(Pet, { from: 'emails', to: 'ownerEmail' }),
    sitting: rel.hasMany(Pet, { from: 'email', to: 'sitterEmails' }),
    sittingForEmails: rel.hasMany(Pet, { from: 'emails', to: 'sitterEmails' }),
    listedPets: rel.hasMany(Pet, { from: 'petIds', to: 'id' }),
    listedPet: rel.belongsTo(Pet, { from: 'petIds', to: 'id', optional: true }),
  },
});

const contract = defineContract({ models: { Owner, Pet, Profile } });
type Contract = typeof contract;
const contractJson = new MongoContractSerializer().serializeContract(contract);

type Document = { readonly _id: string } & Record<string, unknown>;

async function insert(mongoDb: Db, collection: string, documents: readonly Document[]) {
  await mongoDb.collection<Document>(collection).insertMany([...documents]);
}

const ids = (related: ReadonlyArray<{ readonly id: string }>) => related.map(({ id }) => id).sort();

describe('include() of a to-one relation that several documents match', () => {
  it(
    'returns each root once, and limit and offset select the same roots as without it',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insert(mongoDb, 'owners', [{ _id: 'o1' }, { _id: 'o2' }, { _id: 'o3' }]);
        await insert(mongoDb, 'profiles', [
          { _id: 'p1', ownerId: 'o1', bio: 'ada' },
          { _id: 'p2', ownerId: 'o1', bio: 'ada' },
          { _id: 'p3', ownerId: 'o2', bio: 'bob' },
        ]);
        const owners = db.owners.select('id').orderBy({ id: 1 });
        const read = async (query: typeof owners) =>
          (await query.include('profile').all().toArray()).map(({ id, profile }) => ({
            id,
            bio: profile?.bio ?? null,
          }));

        expect({
          all: await read(owners),
          limit: await read(owners.limit(2)),
          offset: await read(owners.offset(1).limit(1)),
        }).toEqual({
          all: [
            { id: 'o1', bio: 'ada' },
            { id: 'o2', bio: 'bob' },
            { id: 'o3', bio: null },
          ],
          limit: [
            { id: 'o1', bio: 'ada' },
            { id: 'o2', bio: 'bob' },
          ],
          offset: [{ id: 'o2', bio: 'bob' }],
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'returns a root once when its key is a list of ids',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insert(mongoDb, 'owners', [
          { _id: 'o1', petIds: ['a', 'b'] },
          { _id: 'o2', petIds: [] },
        ]);
        await insert(mongoDb, 'pets', [{ _id: 'a' }, { _id: 'b' }]);

        const rows = await db.owners
          .select('id')
          .orderBy({ id: 1 })
          .include('listedPet')
          .all()
          .toArray();

        expect(rows.map(({ id, listedPet }) => [id, listedPet === null])).toEqual([
          ['o1', false],
          ['o2', true],
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('include() over keys that are null, missing or lists', () => {
  it(
    'joins nothing to a root whose key is missing or null',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insert(mongoDb, 'owners', [{ _id: 'missing' }, { _id: 'null', email: null }]);
        await insert(mongoDb, 'pets', [
          { _id: 'missing' },
          { _id: 'null', owner_email: null, sitterEmails: null },
          { _id: 'list', sitterEmails: [null, 'd'] },
        ]);
        await insert(mongoDb, 'profiles', [
          { _id: 'missing', bio: 'x' },
          { _id: 'null', ownerEmail: null, bio: 'x' },
        ]);

        const rows = await db.owners
          .select('id')
          .orderBy({ id: 1 })
          .include('emailProfile')
          .include('pets')
          .include('sitting')
          .all()
          .toArray();

        expect(rows).toEqual([
          { id: 'missing', emailProfile: null, pets: [], sitting: [] },
          { id: 'null', emailProfile: null, pets: [], sitting: [] },
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'joins every document with the real key, also through a list on either side',
    () =>
      withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
        await insert(mongoDb, 'owners', [
          { _id: 'empty', emails: [], petIds: [] },
          { _id: 'lists', emails: ['d', 'e'], petIds: ['d1', 'e1'] },
          { _id: 'nullInList', emails: [null, 'e'] },
          { _id: 'one', email: 'd' },
        ]);
        await insert(mongoDb, 'pets', [
          { _id: 'd1', owner_email: 'd', sitterEmails: [null, 'd'] },
          { _id: 'd2', owner_email: 'd', sitterEmails: ['d', 'e'] },
          { _id: 'e1', owner_email: 'e', sitterEmails: ['e'] },
          { _id: 'emptyList', sitterEmails: [] },
          { _id: 'missing' },
          { _id: 'null', owner_email: null, sitterEmails: null },
          { _id: 'nullInList', sitterEmails: [null] },
        ]);

        const rows = await db.owners
          .orderBy({ id: 1 })
          .include('pets')
          .include('petsOfEmails')
          .include('sitting')
          .include('sittingForEmails')
          .include('listedPets')
          .all()
          .toArray();

        expect(
          rows.map((row) => ({
            id: row.id,
            pets: ids(row.pets),
            petsOfEmails: ids(row.petsOfEmails),
            sitting: ids(row.sitting),
            sittingForEmails: ids(row.sittingForEmails),
            listedPets: ids(row.listedPets),
          })),
        ).toEqual([
          {
            id: 'empty',
            pets: [],
            petsOfEmails: [],
            sitting: [],
            sittingForEmails: [],
            listedPets: [],
          },
          {
            id: 'lists',
            pets: [],
            petsOfEmails: ['d1', 'd2', 'e1'],
            sitting: [],
            sittingForEmails: ['d1', 'd2', 'e1'],
            listedPets: ['d1', 'e1'],
          },
          {
            id: 'nullInList',
            pets: [],
            petsOfEmails: ['e1'],
            sitting: [],
            sittingForEmails: ['d2', 'e1'],
            listedPets: [],
          },
          {
            id: 'one',
            pets: ['d1', 'd2'],
            petsOfEmails: [],
            sitting: ['d1', 'd2'],
            sittingForEmails: [],
            listedPets: [],
          },
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  describe('when both keys are lists and a document stores a single value', () => {
    const unchecked = { bypassDocumentValidation: true };

    it(
      'joins by the single value of a root as by a list of one',
      () =>
        withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
          await mongoDb.collection<Document>('owners').insertMany(
            [
              { _id: 'list', emails: ['d'] },
              { _id: 'single', emails: 'd' },
            ],
            unchecked,
          );
          await mongoDb
            .collection<Document>('pets')
            .insertMany(
              [
                { _id: 'list', sitterEmails: [null, 'd'] },
                { _id: 'missing' },
                { _id: 'other', sitterEmails: 'e' },
              ],
              unchecked,
            );

          const rows = await db.owners
            .select('id')
            .orderBy({ id: 1 })
            .include('sittingForEmails')
            .all()
            .toArray();

          expect(rows.map((row) => [row.id, ids(row.sittingForEmails)])).toEqual([
            ['list', ['list']],
            ['single', ['list']],
          ]);
        }),
      timeouts.spinUpMongoMemoryServer,
    );

    it(
      'joins a related document by its single value, which the read then refuses',
      () =>
        withMongoPort<Contract>({ contractJson }, async ({ db, mongoDb }) => {
          await insert(mongoDb, 'owners', [{ _id: 'list', emails: ['d'] }]);
          await mongoDb
            .collection<Document>('pets')
            .insertMany([{ _id: 'single', sitterEmails: 'd' }], unchecked);

          await expect(
            db.owners.select('id').include('sittingForEmails').all().toArray(),
          ).rejects.toMatchObject({
            code: 'RUNTIME.DECODE_FAILED',
            details: {
              reason: 'not-a-list',
              collection: 'owners',
              path: 'sittingForEmails.0.sitterEmails',
            },
          });
        }),
      timeouts.spinUpMongoMemoryServer,
    );
  });
});

const Task = model('Task', {
  collection: 'tasks',
  fields: {
    id: field.scalar(type.String()).mongo({ field: '_id' }),
    kind: field.scalar(type.String()).mongo({ field: 'task_kind' }),
  },
  discriminator: {
    field: 'kind',
    variants: { Bug: { value: 'bug' }, Feature: { value: 'feature' } },
  },
});

const Bug = model('Bug', {
  collection: 'tasks',
  base: Task,
  fields: {
    assigneeId: field.scalar(type.String()),
    severity: field.scalar(type.String()),
  },
});

const Feature = model('Feature', {
  collection: 'tasks',
  base: Task,
  fields: { assigneeId: field.scalar(type.String()), release: field.scalar(type.String()) },
});

const Person = model('Person', {
  collection: 'people',
  fields: { id: field.scalar(type.String()).mongo({ field: '_id' }) },
  relations: {
    bug: rel.hasOne(Bug, { from: 'id', to: 'assigneeId' }),
    bugs: rel.hasMany(Bug, { from: 'id', to: 'assigneeId' }),
  },
});

const taskContract = defineContract({ models: { Task, Bug, Feature, Person } });
const taskContractJson = new MongoContractSerializer().serializeContract(taskContract);

describe('include() of a relation to a variant', () => {
  it(
    'returns only the documents of that variant',
    () =>
      withMongoPort<typeof taskContract>(
        { contractJson: taskContractJson },
        async ({ db, mongoDb }) => {
          await insert(mongoDb, 'people', [{ _id: 'p1' }, { _id: 'p2' }]);
          await insert(mongoDb, 'tasks', [
            { _id: 't1', task_kind: 'feature', assigneeId: 'p1', release: '8.1' },
            { _id: 't2', task_kind: 'bug', assigneeId: 'p1', severity: 'high' },
            { _id: 't3', task_kind: 'feature', assigneeId: 'p2', release: '8.2' },
          ]);

          const rows = await db.people
            .orderBy({ id: 1 })
            .include('bug')
            .include('bugs')
            .all()
            .toArray();

          expect(
            rows.map(({ id, bug, bugs }) => ({
              id,
              bug: bug?.severity ?? null,
              bugs: bugs.map(({ severity }) => severity),
            })),
          ).toEqual([
            { id: 'p1', bug: 'high', bugs: ['high'] },
            { id: 'p2', bug: null, bugs: [] },
          ]);
        },
      ),
    timeouts.spinUpMongoMemoryServer,
  );
});
