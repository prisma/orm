import { defineContract, field, index, model, rel, type } from '@internal/mongo/contract-builder';

export function buildContract() {
  const User = model('User', {
    collection: 'users',
    fields: {
      id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
      name: field.scalar(type.String()),
    },
  });
  return defineContract({
    models: {
      User,
      Shop: model('Shop', {
        collection: 'shops',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          authorId: field.scalar(type.ObjectId()),
        },
        relations: { author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id') }) },
        indexes: [index({ 'author.name': 1 })],
      }),
    },
  });
}
