import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';

/** `Post.author` is optional over the required `Post.authorId`, which the database does not constrain. */
export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, rel, type }) => {
    const User = model('User', {
      fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
    }).sql({ table: 'user' });
    const Post = model('Post', {
      fields: { id: field.column(type.Int()).id(), authorId: field.column(type.Int()) },
      relations: {
        author: rel.belongsTo(User, { from: 'authorId', to: 'id', optional: true }),
      },
    }).sql({ table: 'post' });
    return { models: { User, Post } };
  },
);
