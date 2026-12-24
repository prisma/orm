import { defineContract, field, model, rel, type, valueObject } from '@prisma/orm-mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });
const Point = valueObject('Point', {
  fields: { x: field.scalar(type.Int()), s: field.scalar(type.String()).many() },
});
const Author = model('Author', {
  collection: 'Author',
  fields: { id: id(), name: field.scalar(type.String()) },
});
export default defineContract({
  valueObjects: { Point },
  models: {
    T: model('T', {
      collection: 'T',
      fields: {
        id: id(),
        s: field.scalar(type.String()),
        i: field.scalar(type.Int()),
        f: field.scalar(type.Float()),
        b: field.scalar(type.Boolean()),
        big: field.scalar(type.BigInt()),
        dt: field.scalar(type.DateTime()),
        oid: field.scalar(type.ObjectId()),
        tags: field.scalar(type.String()).many(),
        point: field.valueObject(Point),
        points: field.valueObject(Point).many(),
      },
    }),
    Author,
    Post: model('Post', {
      collection: 'Post',
      fields: { id: id(), authorId: field.scalar(type.ObjectId()) },
      relations: {
        author: rel.belongsTo('Author', { from: 'authorId', to: 'id' }),
        cover: rel.hasOne('Cover'),
        comments: rel.hasMany('Comment'),
      },
    }),
    Cover: model('Cover', { owner: 'Post', fields: { imageId: field.scalar(type.ObjectId()), alt: field.scalar(type.String()).optional() } }),
    Comment: model('Comment', { owner: 'Post', fields: { byId: field.scalar(type.ObjectId()) } }),
  },
});
