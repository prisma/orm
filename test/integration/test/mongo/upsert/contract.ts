import { defineContract } from '@internal/mongo/contract-builder';

export const contract = defineContract({}, ({ field, index, model, type, valueObject }) => {
  const Place = valueObject('Place', {
    fields: { city: field.scalar(type.String()), zip: field.scalar(type.String()).optional() },
  });
  const Item = valueObject('Item', {
    fields: {
      label: field.scalar(type.String()).optional(),
      size: field.scalar(type.Int32()).optional(),
      marks: field.scalar(type.String()).many(),
    },
  });
  const Doc = model('Doc', {
    collection: 'docs',
    fields: {
      id: field.scalar(type.String()).mongo({ field: '_id' }),
      key: field.scalar(type.String()),
      int32: field.scalar(type.Int32()),
      int64: field.scalar(type.BigInt()),
      double: field.scalar(type.Double()),
      decimal: field.scalar(type.Decimal({ as: 'string' })),
      tags: field.scalar(type.String()).many(),
      items: field.valueObject(Item).many(),
      place: field.valueObject(Place).optional(),
      note: field.scalar(type.String()).optional(),
      rating: field.scalar(type.Int32()).optional(),
      labels: field.scalar(type.String()).optional().many(),
      anything: field.scalar(type.Bson()).optional().many(),
    },
    indexes: [index({ key: 1 }, { unique: true })],
  });
  const Task = model('Task', {
    collection: 'tasks',
    fields: {
      id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
      kind: field.scalar(type.String()),
      code: field.scalar(type.String()),
      count: field.scalar(type.Int32()),
    },
    indexes: [index({ code: 1 }, { unique: true })],
    discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
  });
  const Bug = model('Bug', {
    collection: 'tasks',
    base: Task,
    fields: { severity: field.scalar(type.String()) },
  });
  return { valueObjects: { Place, Item }, models: { Doc, Task, Bug } };
});
