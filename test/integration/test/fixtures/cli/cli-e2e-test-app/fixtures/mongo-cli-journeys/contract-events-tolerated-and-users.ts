import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

const Event = model('Event', {
  collection: 'events',
  controlPolicy: 'tolerated',
  fields: {
    _id: field.scalar(type.ObjectId()),
    name: field.scalar(type.String()),
  },
});

const User = model('User', {
  collection: 'users',
  fields: {
    _id: field.scalar(type.ObjectId()),
    email: field.scalar(type.String()),
  },
});

export const contract = defineContract({
  models: { Event, User },
});
