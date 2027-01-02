import { type ContractModel, coreHash } from '@internal/contract/types';
import { MongoCollection, type MongoModelStorage } from '@internal/mongo-contract';
import type { MongoFieldShape, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import {
  type MongoAndExpr,
  MongoFieldFilter,
  MongoLimitStage,
  MongoLookupStage,
  MongoMatchStage,
  type MongoPipelineStage,
  MongoProjectStage,
  MongoSkipStage,
  MongoSortStage,
  MongoUnwindStage,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import type { MongoCollectionState } from '../src/collection-state';
import { emptyCollectionState } from '../src/collection-state';
import { compileMongoQuery } from '../src/compile';

const testUserModel: ContractModel<MongoModelStorage> = {
  storage: {
    fields: {
      _id: { field: '_id' },
      name: { field: 'name' },
      email: { field: 'email' },
      age: { field: 'age' },
      active: { field: 'active' },
      tags: { field: 'tags' },
      address: { field: 'address' },
    },
    collection: 'users',
  },
  relations: {},
  fields: {
    _id: {
      nullable: false,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
    },
    name: {
      nullable: false,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/string@1' },
    },
    email: {
      nullable: false,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/string@1' },
    },
    age: {
      nullable: false,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/int32@1' },
    },
    active: {
      nullable: true,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/boolean@1' },
    },
    tags: {
      nullable: false,
      type: { kind: 'scalar', codecId: 'mongo/string@1' },
      many: { elementNullable: false },
    },
    address: {
      nullable: false,
      many: false,
      type: {
        kind: 'valueObject',
        plane: 'storage',
        namespaceId: 'unbound',
        entityKind: 'valueObject',
        entityName: 'Address',
      },
    },
  },
};

const testPostModel: ContractModel<MongoModelStorage> = {
  storage: {
    fields: { _id: { field: '_id' }, title: { field: 'title' }, authorId: { field: 'authorId' } },
    collection: 'posts',
  },
  relations: {},
  fields: {
    _id: {
      nullable: false,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
    },
    title: {
      nullable: false,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/string@1' },
    },
    authorId: {
      nullable: false,
      many: false,
      type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
    },
  },
};

const testHash = 'test-hash';

const emptyContract = { storage: { storageHash: coreHash(testHash), namespaces: {} } };

function stages(plan: MongoQueryPlan): ReadonlyArray<MongoPipelineStage> {
  if (plan.command.kind !== 'aggregate')
    throw new Error(`Expected aggregate, got ${plan.command.kind}`);
  return plan.command.pipeline;
}

describe('compileMongoQuery', () => {
  it('produces empty pipeline from empty state', () => {
    const plan = compileMongoQuery(
      'users',
      emptyCollectionState(),
      testHash,
      testUserModel,
      emptyContract,
    );
    expect(plan.collection).toBe('users');
    expect(plan.command.kind).toBe('aggregate');
    expect(stages(plan)).toEqual([]);
    expect(plan.meta.lane).toBe('mongo-orm');
    expect(plan.meta.storageHash).toBe(testHash);
  });

  it('compiles a single filter to $match', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      filters: [MongoFieldFilter.eq('name', 'Alice')],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toHaveLength(1);
    const match = stages(plan)[0] as MongoMatchStage;
    expect(match).toBeInstanceOf(MongoMatchStage);
    expect(match.filter.kind).toBe('field');
  });

  it('combines multiple filters with $and', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      filters: [MongoFieldFilter.eq('name', 'Alice'), MongoFieldFilter.gte('age', 18)],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toHaveLength(1);
    const match = stages(plan)[0] as MongoMatchStage;
    expect(match.filter.kind).toBe('and');
    expect((match.filter as MongoAndExpr).exprs).toHaveLength(2);
  });

  it('compiles selectedFields to $project with _id suppressed', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      selectedFields: ['name', 'email'],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toHaveLength(1);
    const project = stages(plan)[0] as MongoProjectStage;
    expect(project).toBeInstanceOf(MongoProjectStage);
    expect(project.projection).toEqual({ name: 1, email: 1, _id: 0 });
  });

  it('preserves _id when explicitly selected', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      selectedFields: ['_id', 'name'],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    const project = stages(plan)[0] as MongoProjectStage;
    expect(project.projection).toEqual({ _id: 1, name: 1 });
  });

  it('skips $project when selectedFields is empty', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      selectedFields: [],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toEqual([]);
  });

  it('compiles orderBy to $sort', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      orderBy: { age: -1, name: 1 },
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toHaveLength(1);
    const sort = stages(plan)[0] as MongoSortStage;
    expect(sort).toBeInstanceOf(MongoSortStage);
    expect(sort.sort).toEqual({ age: -1, name: 1 });
  });

  it('compiles limit to $limit', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      limit: 10,
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toHaveLength(1);
    const limit = stages(plan)[0] as MongoLimitStage;
    expect(limit).toBeInstanceOf(MongoLimitStage);
    expect(limit.limit).toBe(10);
  });

  it('compiles offset to $skip', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      offset: 5,
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toHaveLength(1);
    const skip = stages(plan)[0] as MongoSkipStage;
    expect(skip).toBeInstanceOf(MongoSkipStage);
    expect(skip.skip).toBe(5);
  });

  it('compiles includes to $lookup + $unwind for to-one', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      includes: [
        {
          relationName: 'author',
          alias: 'author',
          targetModelName: 'User',
          targetModel: testUserModel,
          variantFilter: undefined,
          from: 'users',
          localField: 'authorId',
          foreignField: '_id',
          cardinality: 'N:1',
        },
      ],
    };
    const plan = compileMongoQuery('posts', state, testHash, testPostModel, emptyContract);
    expect(stages(plan)).toEqual([
      new MongoLookupStage({
        from: 'users',
        localField: 'authorId',
        foreignField: '_id',
        as: 'author',
      }),
      new MongoUnwindStage('$author', true),
    ]);
  });

  it('limits a to-one $lookup whose local key is a list of ids', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      includes: [
        {
          relationName: 'tagPost',
          alias: 'tagPost',
          targetModelName: 'Post',
          targetModel: testPostModel,
          variantFilter: undefined,
          from: 'posts',
          localField: 'tags',
          foreignField: '_id',
          cardinality: 'N:1',
        },
      ],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toEqual([
      new MongoLookupStage({
        from: 'posts',
        localField: 'tags',
        foreignField: '_id',
        as: 'tagPost',
        pipeline: [new MongoLimitStage(1)],
      }),
      new MongoUnwindStage('$tagPost', true),
    ]);
  });

  it('compiles includes to $lookup without $unwind for to-many', () => {
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      includes: [
        {
          relationName: 'posts',
          alias: 'posts',
          targetModelName: 'Post',
          targetModel: testPostModel,
          variantFilter: undefined,
          from: 'posts',
          localField: '_id',
          foreignField: 'authorId',
          cardinality: '1:N',
        },
      ],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
    expect(stages(plan)).toHaveLength(1);
    expect(stages(plan)[0]).toBeInstanceOf(MongoLookupStage);
  });

  it('orders stages: $match → $sort → $skip → $limit → $lookup → $project', () => {
    const state: MongoCollectionState = {
      filters: [MongoFieldFilter.eq('active', true)],
      variantFilter: undefined,
      whereAll: false,
      includes: [
        {
          relationName: 'posts',
          alias: 'posts',
          targetModelName: 'Post',
          targetModel: testPostModel,
          variantFilter: undefined,
          from: 'posts',
          localField: '_id',
          foreignField: 'authorId',
          cardinality: '1:N',
        },
      ],
      orderBy: { name: 1 },
      offset: 10,
      limit: 5,
      selectedFields: ['_id', 'name', 'email'],
    };
    const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);

    const stageKinds = stages(plan).map((s) => s.kind);
    expect(stageKinds).toEqual(['match', 'sort', 'skip', 'limit', 'lookup', 'project']);
  });

  describe('resultShape from contract', () => {
    it('full model maps scalar fields to leaf codec shapes', () => {
      const plan = compileMongoQuery(
        'users',
        emptyCollectionState(),
        testHash,
        testUserModel,
        emptyContract,
      );
      expect(plan.resultShape?.kind).toBe('document');
      if (plan.resultShape?.kind !== 'document') return;
      expect(plan.resultShape.fields['name']).toEqual({
        kind: 'leaf',
        codecId: 'mongo/string@1',
        nullable: false,
      });
      expect(plan.resultShape.fields['address']?.kind).toBe('unknown');
    });

    it('scalar many field is array with leaf element', () => {
      const plan = compileMongoQuery(
        'users',
        emptyCollectionState(),
        testHash,
        testUserModel,
        emptyContract,
      );
      if (plan.resultShape?.kind !== 'document') throw new Error('expected document');
      expect(plan.resultShape.fields['tags']).toEqual({
        kind: 'array',
        nullable: false,
        element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      });
    });

    it('selection narrows result shape fields', () => {
      const state: MongoCollectionState = {
        ...emptyCollectionState(),
        selectedFields: ['name', 'email'],
      };
      const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
      if (plan.resultShape?.kind !== 'document') throw new Error('expected document');
      expect(Object.keys(plan.resultShape.fields).sort()).toEqual(['email', 'name']);
    });

    it('include describes the related document with the target model`s fields', () => {
      const state: MongoCollectionState = {
        ...emptyCollectionState(),
        includes: [
          {
            relationName: 'author',
            alias: 'author',
            targetModelName: 'User',
            targetModel: testUserModel,
            variantFilter: undefined,
            from: 'users',
            localField: 'authorId',
            foreignField: '_id',
            cardinality: 'N:1',
          },
        ],
      };
      const plan = compileMongoQuery('posts', state, testHash, testPostModel, emptyContract);
      if (plan.resultShape?.kind !== 'document') throw new Error('expected document');
      expect(plan.resultShape.fields['author']).toMatchObject({
        kind: 'document',
        nullable: true,
        fields: {
          _id: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
          age: { kind: 'leaf', codecId: 'mongo/int32@1', nullable: false },
        },
      });
    });
  });

  it('describes what a required relation joins as required, with what its failure names', () => {
    const requiredRelation = {
      relation: 'author',
      keyFields: [{ name: 'authorId', storedName: 'authorId' }],
      relatedModel: 'User',
      referencedFields: [{ name: '_id', storedName: '_id' }],
    };
    const state: MongoCollectionState = {
      ...emptyCollectionState(),
      includes: [
        {
          relationName: 'author',
          alias: 'author',
          targetModelName: 'User',
          targetModel: testUserModel,
          variantFilter: undefined,
          from: 'users',
          localField: 'authorId',
          foreignField: '_id',
          cardinality: 'N:1',
          requiredRelation,
        },
      ],
    };
    const { resultShape } = compileMongoQuery(
      'posts',
      state,
      testHash,
      testPostModel,
      emptyContract,
    );
    expect(resultShape).toMatchObject({
      fields: { author: { nullable: false, requiredRelation } },
    });
  });

  it.each([
    { posts: 'managed', users: 'tolerated' },
    { posts: 'tolerated', users: 'managed' },
  ] as const)(
    'lets the collection of each document decide whether its missing list is empty: %o',
    (control) => {
      const collection = {
        posts: new MongoCollection({ control: control.posts }),
        users: new MongoCollection({ control: control.users }),
      };
      const contract = {
        storage: { namespaces: { unbound: { id: 'unbound', entries: { collection } } } },
      } as unknown as Parameters<typeof compileMongoQuery>[4];
      const { tags } = testUserModel.fields;
      const { tags: storedTags } = testUserModel.storage.fields;
      if (tags === undefined || storedTags === undefined) throw new Error('User has tags');
      const postWithTags: ContractModel<MongoModelStorage> = {
        ...testPostModel,
        fields: { ...testPostModel.fields, tags },
        storage: {
          ...testPostModel.storage,
          fields: { ...testPostModel.storage.fields, tags: storedTags },
        },
      };
      const state: MongoCollectionState = {
        ...emptyCollectionState(),
        includes: [
          {
            relationName: 'author',
            alias: 'author',
            targetModelName: 'User',
            targetModel: testUserModel,
            variantFilter: undefined,
            from: 'users',
            localField: 'authorId',
            foreignField: '_id',
            cardinality: 'N:1',
          },
        ],
      };
      const { resultShape } = compileMongoQuery('posts', state, testHash, postWithTags, contract);
      if (resultShape?.kind !== 'document') throw new Error('expected document');
      const { author } = resultShape.fields;
      if (author?.kind !== 'document') throw new Error('expected document');

      const isFilled = (shape: MongoFieldShape | undefined) =>
        shape?.kind === 'array' && shape.whenMissing?.kind === 'empty-list';
      expect({
        posts: isFilled(resultShape.fields['tags']),
        users: isFilled(author.fields['tags']),
      }).toEqual({ posts: control.posts === 'managed', users: control.users === 'managed' });
    },
  );

  describe('select combined with include', () => {
    it('$project retains to-many relation alias from includes', () => {
      const state: MongoCollectionState = {
        ...emptyCollectionState(),
        selectedFields: ['name'],
        includes: [
          {
            relationName: 'posts',
            alias: 'posts',
            targetModelName: 'Post',
            targetModel: testPostModel,
            variantFilter: undefined,
            from: 'posts',
            localField: '_id',
            foreignField: 'authorId',
            cardinality: '1:N',
          },
        ],
      };
      const plan = compileMongoQuery('users', state, testHash, testUserModel, emptyContract);
      const projectStage = stages(plan).find((s) => s.kind === 'project') as
        | MongoProjectStage
        | undefined;
      expect(projectStage).toBeDefined();
      expect(projectStage!.projection).toEqual({ name: 1, posts: 1, _id: 0 });
    });

    it('$project retains to-one relation alias from includes', () => {
      const state: MongoCollectionState = {
        ...emptyCollectionState(),
        selectedFields: ['title'],
        includes: [
          {
            relationName: 'author',
            alias: 'author',
            targetModelName: 'User',
            targetModel: testUserModel,
            variantFilter: undefined,
            from: 'users',
            localField: 'authorId',
            foreignField: '_id',
            cardinality: 'N:1',
          },
        ],
      };
      const plan = compileMongoQuery('posts', state, testHash, testPostModel, emptyContract);
      expect(stages(plan).map((s) => s.kind)).toEqual(['lookup', 'unwind', 'project']);
      const projectStage = stages(plan).find((s) => s.kind === 'project') as
        | MongoProjectStage
        | undefined;
      expect(projectStage).toBeDefined();
      expect(projectStage!.projection).toEqual({ title: 1, author: 1, _id: 0 });
    });
  });
});
