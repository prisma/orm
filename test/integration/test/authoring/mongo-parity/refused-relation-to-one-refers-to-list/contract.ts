import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

export function buildContract() {
  return defineContract({
    models: {
      Post: model('Post', {
        collection: 'posts',
        fields: { id: id(), tagIDs: field.scalar(type.ObjectId()).many() },
      }),
      Tag: model('Tag', {
        collection: 'tags',
        fields: { id: id() },
        relations: { post: rel.hasOne('Post', { from: 'id', to: 'tagIDs' }) },
      }),
    },
  });
}
