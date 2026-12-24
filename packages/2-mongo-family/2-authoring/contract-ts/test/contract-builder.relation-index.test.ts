import { describe, expect, it } from 'vitest';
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
          'Relation "Post.author" implies the index "authorId_1" in collection "posts", but index 0 of model "Post" has that name and does not serve the relation. Give that index another name with the index option name, or pass index: false to the relation to do without its index.',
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
