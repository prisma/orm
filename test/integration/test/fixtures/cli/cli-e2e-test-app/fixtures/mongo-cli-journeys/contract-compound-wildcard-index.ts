import { defineContract, field, index, model, type } from '@internal/mongo/contract-builder';

const Event = model('Event', {
  collection: 'events',
  fields: {
    _id: field.scalar(type.ObjectId()),
    tenantId: field.scalar(type.String()),
    metadata: field.scalar(type.Json()),
  },
  indexes: [index({ tenantId: 1, 'metadata.$**': 1 })],
});

export const contract = defineContract({
  models: { Event },
});
