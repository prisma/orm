import {
  defineContract,
  now,
  postgres18,
  postgresDriver,
  rel,
} from '@prisma/orm-postgres/contract-builder';

export const plain = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, gen, type }) => {
    const User = model('User', {
      fields: {
        id: field.column(type.Char(36)).id().onCreate(gen.uuid()),
        email: field.column(type.String()),
        createdAt: field.column(type.DateTime()).default(now()).onCreate(gen.now()),
      },
    });
    const Post = model('Post', {
      fields: {
        id: field.column(type.Char(36)).id().onCreate(gen.uuid()),
        userId: field.column(type.Char(36)),
      },
    });
    return {
      models: {
        User: User.relations({ posts: rel.hasMany(Post, { by: 'userId' }) }).sql({ table: 'user' }),
        Post: Post.relations({ user: rel.belongsTo(User, { from: 'userId', to: 'id' }) }).sql({
          table: 'post',
        }),
      },
    };
  },
);
