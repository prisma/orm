import {
  defineContract,
  field,
  index,
  model,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';

const Address = valueObject('Address', {
  fields: { street: field.scalar(type.String()) },
});

export function buildContract() {
  return defineContract({
    valueObjects: { Address },
    models: {
      Doc: model('Doc', {
        collection: 'docs',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          authorId: field.scalar(type.ObjectId()).mongo({ field: 'author_id' }),
          address: field.valueObject(Address).mongo({ field: 'addr' }),
        },
        indexes: [
          index({ authorId: 1 }, { partialFilterExpression: { 'address.street': 'Elm St' } }),
        ],
      }),
    },
  });
}
