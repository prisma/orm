import { defineContract, field, model, rel, type } from '@prisma/orm-mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });
const text = () => field.scalar(type.String());

const Post = model('Post', {
  collection: 'contents',
  fields: { id: id(), kind: text(), title: text() },
  storageRelations: { author: { field: 'written_by' } },
  relations: { author: rel.hasOne('Author'), comments: rel.hasMany('Comment') },
});

const Author = model('Author', {
  owner: Post,
  fields: { name: text() },
});

const Comment = model('Comment', {
  owner: Post,
  fields: { text: text(), likes: field.scalar(type.Int32()).optional() },
});

const Page = model('Page', {
  collection: 'contents',
  fields: { id: id(), kind: text(), path: text() },
});

export default defineContract({}, () => ({
  models: { Page, Post, Author, Comment },
  roots: { pages: 'Page', posts: 'Post' },
}));
