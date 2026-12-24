import { defineContract, field, index, model, rel, type } from '@internal/mongo/contract-builder';

const User = model('User', {
  collection: 'users',
  fields: { id: field.scalar(type.ObjectId()).mongo({ field: '_id' }) },
  relations: {
    posts: rel.hasMany('Post', { from: 'id', to: 'authorId' }),
    reviewed: rel.hasMany('Post', { from: 'id', to: 'reviewerId' }),
    edited: rel.hasMany('Post', { from: 'id', to: 'editorId' }),
    approved: rel.hasMany('Post', { from: 'id', to: 'approverId' }),
    drafts: rel.hasMany('Article', { from: 'id', to: 'ownerId' }),
    videos: rel.hasMany('Video', { from: 'id', to: 'ownerId' }),
  },
});

const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    kind: field.scalar(type.String()),
    title: field.scalar(type.String()),
    authorId: field.scalar(type.ObjectId()).mongo({ field: 'author_id' }),
    reviewerId: field.scalar(type.ObjectId()).optional(),
    editorId: field.scalar(type.ObjectId()),
    approverId: field.scalar(type.ObjectId()),
  },
  relations: {
    author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id') }),
    reviewer: rel.belongsTo(User, { from: 'reviewerId', to: User.ref('id'), index: true }),
    editor: rel.belongsTo(User, { from: 'editorId', to: User.ref('id'), index: false }),
    approver: rel.belongsTo(User, { from: 'approverId', to: User.ref('id') }),
  },
  indexes: [
    index({ approverId: 1, title: -1 }),
    index({ authorId: 1 }, { sparse: true, name: 'author_sparse' }),
  ],
  discriminator: {
    field: 'kind',
    variants: { Article: { value: 'article' }, Video: { value: 'video' } },
  },
});

const owned = {
  base: Post,
  fields: { ownerId: field.scalar(type.ObjectId()) },
  relations: { owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id') }) },
} as const;

export const contract = defineContract({
  models: { User, Post, Article: model('Article', owned), Video: model('Video', owned) },
});
