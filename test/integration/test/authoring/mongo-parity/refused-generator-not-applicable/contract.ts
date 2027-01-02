import { defineContract } from '@internal/mongo/contract-builder';

export function buildContract() {
  return defineContract({}, ({ field, gen, model, type }) => ({
    models: {
      Doc: model('Doc', {
        collection: 'docs',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }).onCreate(gen.uuid()),
          count: field.scalar(type.Int32()).onCreate(gen.nanoid()),
        },
      }),
    },
  }));
}
