import { MongoAggFieldRef, MongoLookupStage } from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { mongoQuery } from '../src/query';
import { sharedCollectionContract } from './fixtures/shared-collection-contract';
import { contextOf } from './fixtures/test-context';

const query = mongoQuery({ context: contextOf(sharedCollectionContract) });

describe('from()', () => {
  it('takes a collection name where a root of another model has the same name', () => {
    const plan = query.from('owners').build();

    expect({ collection: plan.collection, shape: plan.resultShape }).toMatchObject({
      collection: 'owners',
      shape: { fields: { name: {} } },
    });
  });

  it('gives the fields of the base model on a polymorphic collection', () => {
    expect(query.from('tasks')._modelName).toBe('Task');
  });

  it('refuses a name that is no collection, and says where a model of that name is stored', () => {
    // @ts-expect-error -- a model's name is not a collection's
    expect(() => query.from('Owner')).toThrow(
      expect.objectContaining({
        code: 'ORM.COLLECTION_UNKNOWN',
        message:
          'from(): the contract stores no model in a collection "Owner". It takes a collection\'s name in the database, not a model\'s. The model "Owner" is stored in the collection "owners". Collections: animals, owners, tasks',
        meta: { collection: 'Owner' },
      }),
    );
  });

  it('refuses a root name that is no collection', () => {
    // @ts-expect-error -- 'bugs' is a root, not a collection
    expect(() => query.from('bugs')).toThrow(
      expect.objectContaining({ code: 'ORM.COLLECTION_UNKNOWN', meta: { collection: 'bugs' } }),
    );
  });

  it('refuses a collection that stores several root models, naming them', () => {
    // @ts-expect-error -- 'animals' stores two root models
    expect(() => query.from('animals')).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'from(): the collection "animals" stores several root models: Cat, Dog. Nothing in its documents tells them apart, so they have no one set of fields. Through the ORM, each of these models reaches the documents of all of them. Or build the command with db.raw. Where there is only mongoQuery(...), as in a migration, use rawCommand(...).',
        meta: { collection: 'animals', models: ['Cat', 'Dog'] },
      }),
    );
  });
});

describe('from() inside lookup()', () => {
  it('takes a collection name where a root of another model has the same name', () => {
    const plan = query
      .from('tasks')
      .lookup((from) =>
        from('owners')
          .on((local, foreign) => ({ local: local.title, foreign: foreign.name }))
          .as('owner'),
      )
      .build();

    expect(plan.command.pipeline).toEqual([
      new MongoLookupStage({
        from: 'owners',
        localField: 'title',
        foreignField: 'name',
        as: 'owner',
      }),
    ]);
  });

  it('refuses a name that is no collection', () => {
    expect(() =>
      query.from('tasks').lookup((from) =>
        // @ts-expect-error -- 'bugs' is a root, not a collection
        from('bugs')
          .on((local) => ({ local: local.title, foreign: local.title }))
          .as('bug'),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.COLLECTION_UNKNOWN',
        message:
          'lookup() from(): the contract stores no model in a collection "bugs". It takes a collection\'s name in the database, not a model\'s. Collections: animals, owners, tasks',
      }),
    );
  });

  it('refuses a collection that stores several root models, naming them', () => {
    expect(() =>
      query.from('owners').lookup((from) =>
        // @ts-expect-error -- 'animals' stores two root models
        from('animals')
          .on((local, foreign) => ({ local: local._id, foreign: foreign._id }))
          .as('pets'),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'lookup() from(): the collection "animals" stores several root models: Cat, Dog. Nothing in its documents tells them apart, so they have no one set of fields. Add the $lookup stage with .pipe(stage), or use the ORM, where each of these models reaches the documents of all of them.',
      }),
    );
  });

  it('leaves .pipe(stage) for such a collection', () => {
    const stage = new MongoLookupStage({
      from: 'animals',
      localField: '_id',
      foreignField: '_id',
      as: 'pets',
    });
    const plan = query
      .from('owners')
      .pipe(stage)
      .addFields((f) => ({ label: { ...f.name, node: MongoAggFieldRef.of('name') } }))
      .build();

    expect(plan.command.pipeline[0]).toBe(stage);
  });
});
