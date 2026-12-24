import { defineContract, field, index, model, rel, type } from '@internal/mongo/contract-builder';

export function buildContract() {
  const User = model('User', {
    collection: 'users',
    fields: { id: field.scalar(type.ObjectId()).mongo({ field: '_id' }) },
  });
  const Post = model('Post', {
    collection: 'posts',
    fields: {
      id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
      kind: field.scalar(type.String()),
    },
    discriminator: {
      field: 'kind',
      variants: { Article: { value: 'article' }, Video: { value: 'video' } },
    },
  });
  return defineContract({
    models: {
      User,
      Post,
      Article: model('Article', {
        base: Post,
        fields: { ownerId: field.scalar(type.ObjectId()) },
        relations: { owner: rel.belongsTo(User, { from: 'ownerId', to: User.ref('id') }) },
      }),
      Video: model('Video', {
        base: Post,
        fields: { ownerId: field.scalar(type.ObjectId()) },
        indexes: [index({ ownerId: 1 })],
      }),
    },
  });
}
