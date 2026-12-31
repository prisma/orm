import { crossRef } from '@internal/contract/types';
import { MongoAggFieldRef, MongoLookupStage } from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { mongoQuery } from '../src/query';
import { sharedCollectionContract } from './fixtures/shared-collection-contract';
import { contextOf } from './fixtures/test-context';

const query = mongoQuery({ context: contextOf(sharedCollectionContract) });

const waysAround = (collection: string) => [
  {
    kind: 'user-choice',
    label: `In an application, build the command with db.raw.collection("${collection}")`,
    reason: 'The values in its rows are those of the driver, such as an ObjectId',
  },
  {
    kind: 'user-choice',
    label:
      'In a migration, use rawAggregate, rawUpdateMany or deleteDocuments, or pass a raw command to rawCommand',
  },
];

const thrownBy = (call: () => unknown) => {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('nothing was thrown');
};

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
          'from(): the contract has no collection "Owner". The model Owner is stored in the collection "owners".',
        meta: { collection: 'Owner' },
      }),
    );
  });

  it.each([
    ['Bug', '"tasks".'],
    [
      'Cat',
      '"animals", where from() can\'t be used: it stores several models (Cat, Dog), and nothing in a document says to which of them it belongs. In an application, use db.raw.collection("animals").',
    ],
  ])('says where the model %s is stored, and what to do if from() refuses that', (model, rest) => {
    expect(() => query.from(model as 'tasks')).toThrow(
      `from(): the contract has no collection "${model}". The model ${model} is stored in the collection ${rest}`,
    );
  });

  it('advises the way that is open for each model, and names the one that db.orm has', () => {
    expect(thrownBy(() => query.from('animals'))).toMatchObject({
      fix: 'In an application, build the command with db.raw.collection("animals"). The values in its rows are those of the driver, such as an ObjectId. In a migration, use rawAggregate, rawUpdateMany or deleteDocuments, or pass a raw command to rawCommand. In an application, use db.orm.owners for the model Cat. Its queries also find, update and delete the documents of the other models, and its rows leave out the fields that this model lacks.',
      nextActions: [
        ...waysAround('animals'),
        {
          kind: 'user-choice',
          label: 'In an application, use db.orm.owners for the model Cat',
          reason:
            'Its queries also find, update and delete the documents of the other models, and its rows leave out the fields that this model lacks',
        },
      ],
    });
  });

  it('writes a root that is no identifier in brackets', () => {
    const contract = {
      ...sharedCollectionContract,
      roots: { ...sharedCollectionContract.roots, 'house-pets': crossRef('Dog') },
    };

    expect(
      thrownBy(() => mongoQuery({ context: contextOf(contract) }).from('animals')),
    ).toMatchObject({
      nextActions: expect.arrayContaining([
        expect.objectContaining({
          label: 'In an application, use db.orm["house-pets"] for the model Dog',
        }),
      ]),
    });
  });

  it.each([
    ['visits', waysAround('visits')],
    ['Owner', [{ kind: 'edit-file', label: 'Pass "owners", the collection of the model Owner' }]],
    [
      'nothing',
      [
        {
          kind: 'user-choice',
          label: 'Pass one of the collections: animals, owners, tasks, visits',
        },
      ],
    ],
  ])('says what to do about from(%j)', (name, nextActions) => {
    expect(thrownBy(() => query.from(name as 'tasks'))).toMatchObject({ nextActions });
  });

  it('gives the advice for the collection of a model that from() refuses', () => {
    const { nextActions } = thrownBy(() => query.from('animals')) as { nextActions: unknown };

    expect(thrownBy(() => query.from('Dog' as 'tasks'))).toMatchObject({ nextActions });
  });

  it('names the collections for a model that has none', () => {
    expect(() => query.from('Address' as 'tasks')).toThrow(
      'from(): the contract has no collection "Address". Collections: animals, owners, tasks, visits',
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
          'from(): can\'t be used on the collection "visits": the contract gives it only to Visit, which it also declares as embedded in Owner, but from() needs a model that is neither embedded nor a variant. In an application, use db.raw.collection("visits").',
        meta: { collection: 'visits', models: ['Visit'] },
      }),
    );
  });

  it('refuses a collection that stores several root models, naming them', () => {
    expect(() => query.from('animals')).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'from(): can\'t be used on the collection "animals": it stores several models (Cat, Dog), and nothing in a document says to which of them it belongs. In an application, use db.raw.collection("animals").',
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
          'from() inside lookup(): the contract has no collection "bugs". Collections: animals, owners, tasks, visits',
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
          'from() inside lookup(): can\'t be used on the collection "animals": it stores several models (Cat, Dog), and nothing in a document says to which of them it belongs. Join it with .pipe(new MongoLookupStage({ from: "animals", ... })).',
        nextActions: [
          {
            kind: 'edit-file',
            label:
              'Join it with .pipe(new MongoLookupStage({ from: "animals", localField, foreignField, as })), from @prisma/orm-mongo/query-ast/execution',
          },
        ],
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
      'from() inside lookup(): can\'t be used on the collection "visits": the contract gives it only to Visit, which it also declares as embedded in Owner, but from() needs a model that is neither embedded nor a variant. Join it with .pipe(new MongoLookupStage({ from: "visits", ... })).',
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
