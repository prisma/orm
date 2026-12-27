import { defineContract, field, index, model, rel, type } from '@internal/mongo/contract-builder';

/** The collation `{ locale: 'en' }` as `getIndexes()` prints it, without its `version`. */
const printed = {
  locale: 'en',
  caseLevel: false,
  caseFirst: 'off',
  strength: 3,
  numericOrdering: false,
  alternate: 'non-ignorable',
  maxVariable: 'punct',
  normalization: false,
  backwards: false,
} as const;

const User = model('User', {
  collection: 'users',
  collectionOptions: { collation: { locale: 'en' } },
  fields: { _id: field.scalar(type.ObjectId()), email: field.scalar(type.String()) },
});

const Post = model('Post', {
  collection: 'posts',
  collectionOptions: { collation: { locale: 'en' } },
  fields: {
    _id: field.scalar(type.ObjectId()),
    authorEmail: field.scalar(type.String()),
    reviewerEmail: field.scalar(type.String()),
  },
  relations: {
    author: rel.belongsTo(User, { from: 'authorEmail', to: User.ref('email') }),
    reviewer: rel.belongsTo(User, { from: 'reviewerEmail', to: User.ref('email') }),
  },
  indexes: [
    index({ authorEmail: 1 }, { name: 'posts_author', collation: printed }),
    index({ reviewerEmail: 1 }, { collation: printed }),
  ],
});

export const contract = defineContract({ models: { User, Post } });
