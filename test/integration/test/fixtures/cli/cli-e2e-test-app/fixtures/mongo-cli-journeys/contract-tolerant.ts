/** Leaves collections alone that it does not declare. */

import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

const User = model('User', {
  collection: 'users',
  fields: { _id: field.scalar(type.ObjectId()), name: field.scalar(type.String()) },
});

export const contract = defineContract({ defaultControlPolicy: 'tolerated', models: { User } });
