import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

export function buildContract() {
  return defineContract({
    models: {
      Post: model('Post', {
        collection: 'posts',
        fields: { id: id(), tagId: field.scalar(type.Uuid()) },
        relations: { tag: rel.belongsTo('Tag', { from: 'tagId', to: 'id' }) },
      }),
      Tag: model('Tag', {
        collection: 'tags',
        fields: { id: field.scalar(type.Bytes()).mongo({ field: '_id' }) },
      }),
    },
  });
}
