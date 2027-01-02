import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';

const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });

const User = model('User', { collection: 'users', fields: { id: id() } });

export const contract = defineContract({
  models: {
    User,
    Post: model('Post', {
      collection: 'posts',
      fields: {
        id: id(),
        authorId: field.scalar(type.ObjectId()),
        editorId: field.scalar(type.ObjectId()),
        reviewerId: field.scalar(type.ObjectId()).optional(),
      },
      relations: {
        author: rel.belongsTo(User, { from: 'authorId', to: 'id' }),
        editor: rel.belongsTo(User, { from: 'editorId', to: 'id', optional: true }),
        reviewer: rel.belongsTo(User, { from: 'reviewerId', to: 'id' }),
      },
    }),
  },
});
