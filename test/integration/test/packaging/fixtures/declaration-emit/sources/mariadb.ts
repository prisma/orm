import { autoincrement, defineContract, rel } from '@prisma/orm-mariadb/contract-builder';

export const mariadb = defineContract({}, ({ field, model, type }) => {
  const User = model('User', {
    fields: {
      id: field.column(type.Int()).id().default(autoincrement()),
      email: field.column(type.String()).unique(),
    },
  });
  const Post = model('Post', {
    fields: {
      id: field.column(type.Int()).id().default(autoincrement()),
      authorId: field.column(type.Int()),
    },
  });
  return {
    models: {
      User: User.relations({ posts: rel.hasMany(Post, { by: 'authorId' }) }),
      Post: Post.relations({ author: rel.belongsTo(User, { from: 'authorId', to: 'id' }) }),
    },
  };
});
