import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

export function buildContract() {
  const Doc = model('Doc', {
    collection: 'docs',
    fields: {
      id: id(),
      kind: field.scalar(type.String()),
      tagIDs: field.scalar(type.ObjectId()).many(),
    },
    discriminator: { field: 'kind', variants: { Post: { value: 'post' } } },
  });
  return defineContract({
    models: {
      Doc,
      Post: model('Post', {
        base: Doc,
        fields: { title: field.scalar(type.String()) },
        relations: { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'id' }) },
      }),
      Tag: model('Tag', { collection: 'tags', fields: { id: id() } }),
    },
  });
}
