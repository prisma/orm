import {
  defineContract,
  field,
  index,
  model,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';

export function buildContract() {
  const Address = valueObject('Address', {
    fields: {
      city: field.scalar(type.String()),
      street: field.scalar(type.String()).optional(),
      meta: field.scalar(type.Json()),
    },
  });
  const Item = valueObject('Item', { fields: { sku: field.scalar(type.String()) } });
  return defineContract({
    models: {
      Shop: model('Shop', {
        collection: 'shops',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          name: field.scalar(type.String()),
          address: field.valueObject(Address),
          items: field.valueObject(Item).many(),
        },
        indexes: [
          index(
            { 'address.street': 1 },
            {
              unique: true,
              sparse: true,
              partialFilterExpression: { 'address.street': { $gte: '' } },
            },
          ),
        ],
      }),
    },
    valueObjects: { Address, Item },
  });
}
