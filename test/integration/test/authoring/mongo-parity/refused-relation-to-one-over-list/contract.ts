import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

export function buildContract() {
  return defineContract({
    models: {
      Post: model('Post', {
        collection: 'posts',
        fields: { id: id(), tagIDs: field.scalar(type.ObjectId()).many() },
        relations: { tag: rel.belongsTo('Tag', { from: 'tagIDs', to: 'id' }) },
      }),
      Tag: model('Tag', { collection: 'tags', fields: { id: id() } }),
    },
  });
}
