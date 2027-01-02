import { defineContract } from '@internal/mongo/contract-builder';

export const contract = defineContract({}, ({ field, gen, index, model, type, valueObject }) => {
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
  const Tagged = valueObject('Tagged', {
    fields: { extra: field.scalar(type.Bson()).optional() },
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
      tagged: field.valueObject(Tagged).optional().many(),
    },
    indexes: [index({ key: 1 }, { unique: true })],
  });
  const Memo = model('Memo', {
    collection: 'memos',
    fields: {
      id: field.scalar(type.String()).mongo({ field: '_id' }),
      text: field.scalar(type.String()).optional(),
      visits: field.scalar(type.Int32()).optional(),
    },
  });
  const Account = model('Account', {
    collection: 'accounts',
    fields: {
      id: field.scalar(type.String()).mongo({ field: '_id' }),
      owner: field.scalar(type.String()),
      name: field.scalar(type.String()),
      balance: field.scalar(type.Int32()),
      changedAt: field.scalar(type.DateTime()).optional().onUpdate(gen.now()),
    },
    indexes: [index({ owner: 1, name: 1 }, { unique: true })],
  });
  const Page = model('Page', {
    collection: 'pages',
    fields: {
      id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
      key: field.scalar(type.String()),
      visits: field.scalar(type.Int32()),
      title: field.scalar(type.String()),
      updatedAt: field.scalar(type.DateTime()).onCreate(gen.now()).onUpdate(gen.now()),
    },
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
  return { valueObjects: { Place, Item, Tagged }, models: { Account, Doc, Memo, Page, Task, Bug } };
});
