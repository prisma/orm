import { defineContract } from '@internal/mongo/contract-builder';

export function buildContract() {
  return defineContract({}, ({ field, gen, model, type }) => ({
    models: {
      Doc: model('Doc', {
        collection: 'docs',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          slug: field.scalar(type.String()).onCreate(gen.nanoid(1)),
        },
      }),
    },
  }));
}
