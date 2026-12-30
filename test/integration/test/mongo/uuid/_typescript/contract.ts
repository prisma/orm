import {
  defineContract,
  field,
  model,
  rel,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';

const Device = valueObject('Device', {
  fields: { serial: field.scalar(type.Uuid()), slots: field.scalar(type.Uuid()).many() },
});
const Part = valueObject('Part', { fields: { data: field.scalar(type.Bytes()) } });
const Owner = model('Owner', {
  collection: 'owners',
  fields: {
    id: field.scalar(type.Uuid()).mongo({ field: '_id' }),
    name: field.scalar(type.String()),
    badge: field.scalar(type.Uuid()).optional(),
    tokens: field.scalar(type.Uuid()).many(),
    device: field.valueObject(Device).optional(),
  },
  relations: { posts: rel.hasMany('Post', { from: 'id', to: 'ownerId' }) },
});
const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: field.scalar(type.Uuid()).mongo({ field: '_id' }),
    title: field.scalar(type.String()),
    ownerId: field.scalar(type.Uuid()),
  },
  relations: { owner: rel.belongsTo(Owner, { from: 'ownerId', to: Owner.ref('id') }) },
});
const Blob = model('Blob', {
  collection: 'blobs',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    data: field.scalar(type.Bytes()).optional(),
    parts: field.scalar(type.Bytes()).many(),
    part: field.valueObject(Part).optional(),
    raw: field.scalar(type.Bson()).optional(),
  },
});
export const contract = defineContract({
  valueObjects: { Device, Part },
  models: { Owner, Post, Blob },
});
