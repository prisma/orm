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
          'from(): the contract has no collection "Owner". Pass a collection\'s name in the database, not a model\'s. The model "Owner" is stored in the collection "owners". Collections that from() takes: owners, tasks',
        meta: { collection: 'Owner' },
      }),
    );
  });

  it.each([
    ['Cat', '"animals", which from() refuses.'],
    ['Bug', '"tasks". Collections'],
  ])('says where the model %s is stored', (model, collection) => {
    expect(() => query.from(model as 'tasks')).toThrow(
      `The model "${model}" is stored in the collection ${collection}`,
    );
  });

  it('refuses a root name that is no collection', () => {
    // @ts-expect-error -- 'bugs' is a root, not a collection
    expect(() => query.from('bugs')).toThrow(
      expect.objectContaining({ code: 'ORM.COLLECTION_UNKNOWN', meta: { collection: 'bugs' } }),
    );
  });

  it('refuses a collection that stores only an embedded model, which compiles', () => {
    expect(() => query.from('visits')).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'from(): can\'t be used on the collection "visits", because it stores only Visit, which is embedded in Owner. In a migration, use rawAggregate(...), rawUpdateMany(...) or deleteDocuments(...), or rawCommand(...) with a raw command, such as RawInsertManyCommand. In an application, write the command with db.raw. Collections that from() takes: owners, tasks',
        meta: { collection: 'visits', models: ['Visit'] },
      }),
    );
  });

  it('refuses a collection that stores several root models, naming them', () => {
    expect(() => query.from('animals')).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'from(): the collection "animals" stores several models: Cat, Dog. Nothing in a document says to which of them it belongs, so from() can\'t tell which fields it has. In a migration, use rawAggregate(...), rawUpdateMany(...) or deleteDocuments(...), or rawCommand(...) with a raw command, such as RawInsertManyCommand. In an application, write the command with db.raw. There, you can also use the ORM (db.orm), but it doesn\'t tell the models apart either: a query also finds, updates and deletes the documents of the other models.',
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
          'from() inside lookup(): the contract has no collection "bugs". Pass a collection\'s name in the database, not a model\'s. Collections that from() takes: owners, tasks',
      }),
    );
  });

  it('refuses a collection that stores several root models, naming them', () => {
    expect(() =>
      query.from('owners').lookup((from) =>
        from('animals')
          .on((local, foreign) => ({ local: local._id, foreign: foreign._id }))
          .as('pets'),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'from() inside lookup(): the collection "animals" stores several models: Cat, Dog. Nothing in a document says to which of them it belongs, so from() can\'t tell which fields it has. Write the $lookup stage yourself and add it with .pipe(stage). In an application, you can also use the ORM (db.orm), but it doesn\'t tell the models apart either: a query also finds the documents of the other models.',
      }),
    );
  });

  it('refuses a collection that stores only an embedded model', () => {
    expect(() =>
      query.from('owners').lookup((from) =>
        from('visits')
          .on((local) => ({ local: local._id, foreign: local._id }))
          .as('visits'),
      ),
    ).toThrow(
      'from() inside lookup(): can\'t be used on the collection "visits", because it stores only Visit, which is embedded in Owner. Write the $lookup stage yourself and add it with .pipe(stage). Collections that from() takes: owners, tasks',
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
