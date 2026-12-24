import {
  defineContract,
  field,
  index,
  model,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';

const Geo = valueObject('Geo', {
  fields: { lat: field.scalar(type.Float()), lng: field.scalar(type.Float()) },
});

const Address = valueObject('Address', {
  fields: {
    city: field.scalar(type.String()),
    street: field.scalar(type.String()).optional(),
    geo: field.valueObject(Geo),
    meta: field.scalar(type.Json()),
  },
});

const Item = valueObject('Item', { fields: { sku: field.scalar(type.String()) } });

const Shop = model('Shop', {
  collection: 'shops',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    name: field.scalar(type.String()),
    kind: field.scalar(type.String()),
    address: field.valueObject(Address).mongo({ field: 'addr' }),
    second: field.valueObject(Address).optional(),
    items: field.valueObject(Item).many(),
  },
  discriminator: { field: 'kind', variants: { Kiosk: { value: 'kiosk' } } },
  indexes: [
    index({ 'address.city': 1 }),
    index({ 'address.street': -1, name: 1 }),
    index({ 'address.geo.lng': 1 }),
    index({ 'address.geo': 1 }),
    index({ 'items.sku': 1 }),
    index({ 'address.city': 'hashed' }),
    index({ 'address.meta.$**': 1 }),
    index({ 'address.geo.lat': 1 }, { unique: true }),
    index({ 'second.city': 1 }, { unique: true, sparse: true }),
    index({ name: 'text', 'address.city': 'text' }),
    index({ id: 1, name: 1 }),
  ],
});

const Kiosk = model('Kiosk', {
  base: Shop,
  fields: { spot: field.valueObject(Address).mongo({ field: 'sp' }) },
  indexes: [index({ 'spot.city': 1 })],
});

export const contract = defineContract({
  models: { Shop, Kiosk },
  valueObjects: { Geo, Address, Item },
});
