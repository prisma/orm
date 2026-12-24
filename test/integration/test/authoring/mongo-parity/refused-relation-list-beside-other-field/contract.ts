import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

export function buildContract() {
  return defineContract({
    models: {
      Post: model('Post', {
        collection: 'posts',
        fields: {
          id: id(),
          org: field.scalar(type.String()),
          tagIDs: field.scalar(type.ObjectId()).many(),
        },
        relations: { tags: rel.hasMany('Tag', { from: ['org', 'tagIDs'], to: ['org', 'id'] }) },
      }),
      Tag: model('Tag', {
        collection: 'tags',
        fields: { id: id(), org: field.scalar(type.String()) },
      }),
    },
  });
}
