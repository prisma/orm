import { defineContract, field, index, model, type } from '@internal/mongo/contract-builder';

export function buildContract() {
  return defineContract({
    models: {
      Doc: model('Doc', {
        collection: 'docs',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          createdAt: field.scalar(type.DateTime()),
        },
        indexes: [
          index(
            { createdAt: 1 },
            { partialFilterExpression: { createdAt: { $gte: { $date: 1577836800000 } } } },
          ),
        ],
      }),
    },
  });
}
