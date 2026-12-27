import {
  defineContract,
  field,
  index,
  model,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';

const Address = valueObject('Address', {
  fields: {
    city: field.scalar(type.String()),
    street: field.scalar(type.String()),
    zip: field.scalar(type.String()),
    code: field.scalar(type.String()),
    note: field.scalar(type.String()),
    meta: field.scalar(type.PlainJson()),
  },
});

const Person = model('Person', {
  collection: 'people',
  collectionOptions: { collation: { locale: 'en', strength: 2 } },
  fields: {
    _id: field.scalar(type.ObjectId()),
    address: field.valueObject(Address).mongo({ field: 'addr' }),
  },
  indexes: [
    index({ 'address.city': 1 }, { unique: true }),
    index({ 'address.city': 1 }, { name: 'city_exact', collation: { locale: 'simple' } }),
    index({ 'address.street': -1 }, { collation: { locale: 'en', strength: 2 } }),
    index({ 'address.zip': 1 }, { collation: { locale: 'fr' } }),
    index({ 'address.code': 'hashed' }),
    index({ 'address.meta.$**': 1 }),
    index({ 'address.note': 'text' }, { collation: { locale: 'simple' } }),
  ],
});

export const contract = defineContract({
  models: { Person },
  valueObjects: { Address },
});
