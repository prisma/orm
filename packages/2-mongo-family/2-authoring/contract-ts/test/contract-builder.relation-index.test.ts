import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineContract, field, index, model, rel } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const User = model('User', {
  collection: 'users',
  fields: { id: field.scalar(type.ObjectId()).mongo({ field: '_id' }) },
});

describe('defineContract with an index that has the name a relation implies', () => {
  it('refuses the relation and names both ways out', () => {
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: {
          User,
          Post: model('Post', {
            collection: 'posts',
            fields: {
              id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
              authorId: field.scalar(type.ObjectId()),
            },
            relations: { author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id') }) },
            indexes: [index({ authorId: 1 }, { sparse: true })],
          }),
        },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.NAME_DUPLICATE',
        message:
          'Prisma gives relation "Post.author" the index "authorId_1" in collection "posts", but index 0 of model "Post" already has that name and does not serve the relation, because it is sparse and leaves out documents. Give that index another name with its option `name`, or pass index: false to the relation if it needs no index.',
        meta: {
          kind: 'index',
          name: 'authorId_1',
          collection: 'posts',
          modelName: 'Post',
          relationName: 'author',
          reason: 'relation-index-name-taken',
        },
      }),
    );
  });
});

describe('the reason defineContract gives when an index that has the name does not serve the relation', () => {
  it.each([
    ['sparse', index({ authorId: 1 }, { sparse: true }), 'it is sparse and leaves out documents'],
    [
      'filter',
      index({ authorId: 1 }, { partialFilterExpression: { title: 'x' } }),
      'its filter leaves out documents',
    ],
    [
      'collation',
      index({ authorId: 1 }, { collation: { locale: 'en' } }),
      'it compares text by another collation than the collection',
    ],
    [
      'fields',
      index({ title: 1 }, { name: 'authorId_1' }),
      "it does not begin with the relation's fields in their order",
    ],
    [
      'keyKind',
      index({ authorId: '2dsphere' }, { name: 'authorId_1' }),
      'not all of its keys are plain ascending or descending ones',
    ],
  ])('%s', (_, written, reason) => {
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: {
          User,
          Post: model('Post', {
            collection: 'posts',
            fields: {
              id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
              title: field.scalar(type.String()),
              authorId: field.scalar(type.ObjectId()),
            },
            relations: { author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id') }) },
            indexes: [written],
          }),
        },
      }),
    ).toThrow(`does not serve the relation, because ${reason}. Give`);
  });

  it('variant', () => {
    const Post = model('Post', {
      collection: 'posts',
      fields: {
        id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
        kind: field.scalar(type.String()),
      },
      discriminator: {
        field: 'kind',
        variants: { Article: { value: 'article' }, Video: { value: 'video' } },
      },
    });
    const ownerId = field.scalar(type.ObjectId());
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: {
          User,
          Post,
          Article: model('Article', {
            base: Post,
            fields: { ownerId },
            relations: { owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id') }) },
          }),
          Video: model('Video', {
            base: Post,
            fields: { ownerId },
            indexes: [index({ ownerId: 1 })],
          }),
        },
      }),
    ).toThrow(
      'index 0 of model "Video" already has that name and does not serve the relation, because it holds only the documents of that variant. Give',
    );
  });
});

describe('defineContract with a unique index that has the name a relation implies', () => {
  it('offers a named plain index', () => {
    expect(() =>
      defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: {
          User,
          Profile: model('Profile', {
            collection: 'profiles',
            fields: {
              id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
              userId: field.scalar(type.ObjectId()).optional(),
            },
            relations: { user: rel.belongsTo(User, { from: 'userId', to: User.ref('id') }) },
            indexes: [index({ userId: 1 }, { unique: true, sparse: true })],
          }),
        },
      }),
    ).toThrow(
      'Keep that unique index, and write index({ userId: 1 }, { name: \'userId_lookup\' }) on model "Profile" for the relation, or pass index: false',
    );
  });
});

describe('defineContract with two relations whose different fields give one index name', () => {
  it('offers a named index for the second, which is accepted', () => {
    const define = (indexes: readonly ReturnType<typeof index>[]) => {
      const Pair = model('Pair', {
        collection: 'pairs',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          a: field.scalar(type.ObjectId()),
          b: field.scalar(type.ObjectId()),
        },
      });
      return defineContract({
        family: mongoFamilyPack,
        target: mongoTargetPack,
        models: {
          User,
          Pair,
          Post: model('Post', {
            collection: 'posts',
            fields: {
              id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
              a: field.scalar(type.ObjectId()),
              b: field.scalar(type.ObjectId()),
              a_1_b: field.scalar(type.ObjectId()),
            },
            relations: {
              compound: rel.belongsTo(Pair, { from: ['a', 'b'], to: ['a', 'b'] }),
              single: rel.belongsTo(User, { from: 'a_1_b', to: User.ref('id') }),
            },
            indexes,
          }),
        },
      });
    };

    expect(() => define([])).toThrow(
      'Prisma gives relation "Post.single" the index "a_1_b_1" in collection "posts", but the index of relation "Post.compound" has the same name. Write index({ a_1_b: 1 }, { name: \'a_1_b_lookup\' }) on model "Post" for this relation, or pass index: false to the relation if it needs no index.',
    );
    expect(() => define([index({ a_1_b: 1 }, { name: 'a_1_b_lookup' })])).not.toThrow();
  });
});

describe('defineContract with a unique index on one of two variants with the same relation', () => {
  const ownerRelation = () => ({
    owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id') }),
  });
  const ownerField = () => ({ ownerId: field.scalar(type.ObjectId()) });

  const define = (names: { readonly article?: string; readonly video?: string }) => {
    const Post = model('Post', {
      collection: 'posts',
      fields: {
        id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
        kind: field.scalar(type.String()),
      },
      discriminator: {
        field: 'kind',
        variants: { Article: { value: 'article' }, Video: { value: 'video' } },
      },
    });
    const named = (name: string | undefined) =>
      name === undefined ? [] : [index({ ownerId: 1 }, { name })];
    return defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: {
        User,
        Post,
        Article: model('Article', {
          base: Post,
          fields: ownerField(),
          relations: ownerRelation(),
          indexes: [index({ ownerId: 1 }, { unique: true, sparse: true }), ...named(names.article)],
        }),
        Video: model('Video', {
          base: Post,
          fields: ownerField(),
          relations: ownerRelation(),
          indexes: named(names.video),
        }),
      },
    });
  };

  it('offers each variant an index with a name of its own, and both are accepted together', () => {
    expect(() => define({})).toThrow(
      'write index({ ownerId: 1 }, { name: \'Article_ownerId_lookup\' }) on model "Article"',
    );
    const article = 'Article_ownerId_lookup';
    expect(() => define({ article })).toThrow(
      'write index({ ownerId: 1 }, { name: \'Video_ownerId_lookup\' }) on model "Video"',
    );
    expect(() => define({ article, video: 'Video_ownerId_lookup' })).not.toThrow();
  });
});

describe('defineContract with a relation on a tolerated collection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const warningsWith = (choice: { readonly index?: boolean }) => {
    const emitWarning = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
    defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: {
        User,
        Post: model('Post', {
          collection: 'posts',
          controlPolicy: 'tolerated',
          fields: {
            id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
            authorId: field.scalar(type.ObjectId()),
          },
          relations: {
            author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id'), ...choice }),
          },
        }),
      },
    });
    return emitWarning.mock.calls;
  };

  it('warns that db verify can fail, and not when the relation says index', () => {
    expect(warningsWith({})).toEqual([
      [
        'Relation "Post.author" adds the index "authorId_1" to collection "posts", whose control policy is "tolerated". Prisma creates the index only together with the collection, so db verify fails if the collection already exists without it. In that case, create the index in the database yourself. Then set index: true on the relation to stop this warning, or set index: false to leave the index out.',
        { code: 'PN_RELATION_INDEX_ON_TOLERATED_COLLECTION' },
      ],
    ]);
    vi.restoreAllMocks();
    expect(warningsWith({ index: true })).toEqual([]);
    vi.restoreAllMocks();
    expect(warningsWith({ index: false })).toEqual([]);
  });
});

describe('the index option of a relation', () => {
  it('is an option of belongsTo only', () => {
    rel.belongsTo(User, { from: 'authorId', to: 'id', index: false });
    rel.belongsTo(User, { from: 'authorId', to: 'id', optional: true, index: true });
    // @ts-expect-error a MongoDB relation takes no index name
    rel.belongsTo(User, { from: 'authorId', to: 'id', index: 'by_author' });
    // @ts-expect-error the side without the join fields has no index option
    rel.hasMany('Post', { from: 'id', to: 'authorId', index: false });
    // @ts-expect-error the side without the join fields has no index option
    rel.hasOne('Post', { from: 'id', to: 'authorId', index: false });
  });
});
