import { defineContract, field, model, rel, type } from '@prisma/orm-mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });
export default defineContract({
  models: {
    Post: model('Post', {
      collection: 'Post',
      fields: {
        id: id(),
        title: field.scalar(type.String()),
        tagIDs: field.scalar(type.ObjectId()).many(),
      },
      relations: { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'id' }) },
    }),
    Tag: model('Tag', {
      collection: 'Tag',
      fields: { id: id(), name: field.scalar(type.String()) },
      relations: { posts: rel.hasMany('Post', { from: 'id', to: 'tagIDs' }) },
    }),
  },
});
