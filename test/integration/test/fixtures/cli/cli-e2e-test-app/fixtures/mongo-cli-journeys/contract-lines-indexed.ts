import { defineContract, field, index, model, rel, type } from '@internal/mongo/contract-builder';

const User = model('User', {
  collection: 'users',
  storageRelations: { lines: { field: 'ln' } },
  fields: {
    _id: field.scalar(type.ObjectId()),
    email: field.scalar(type.String()),
  },
  relations: { lines: rel.hasMany('Line') },
  indexes: [index({ 'lines.sku': 1 }), index({ lines: 1 })],
});

const Line = model('Line', {
  owner: User,
  fields: { sku: field.scalar(type.String()).mongo({ field: 's' }) },
});

export const contract = defineContract({ models: { User, Line } });
