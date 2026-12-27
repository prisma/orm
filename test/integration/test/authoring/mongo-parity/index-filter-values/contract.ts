import { Long, ObjectId, Timestamp } from '@internal/mongo/bson';
import { defineContract, field, index, model, type } from '@internal/mongo/contract-builder';

export const contract = defineContract({
  models: {
    Order: model('Order', {
      collection: 'orders',
      fields: {
        id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
        createdBy: field.scalar(type.ObjectId()),
        createdAt: field.scalar(type.DateTime()),
        total: field.scalar(type.BigInt()),
        status: field.scalar(type.String()),
      },
      indexes: [
        index(
          { createdBy: 1 },
          {
            partialFilterExpression: {
              createdBy: { $gte: new ObjectId('000000000000000000000000') },
            },
          },
        ),
        index(
          { createdAt: 1 },
          {
            partialFilterExpression: {
              createdAt: { $gte: new Date('2020-01-01T00:00:00Z') },
              status: 'open',
            },
          },
        ),
        index(
          { total: 1 },
          { partialFilterExpression: { total: { $gt: Long.fromString('9007199254740993') } } },
        ),
        index(
          { status: 1 },
          {
            partialFilterExpression: {
              changedAt: { $gte: new Timestamp({ t: 1, i: 2 }) },
              status: { $eq: /^o/i },
            },
          },
        ),
      ],
    }),
  },
});
