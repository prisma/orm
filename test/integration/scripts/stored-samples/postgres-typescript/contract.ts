import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

/** `Book.author` is optional over the required `Book.authorId`, because no foreign key guarantees the author. */
export default defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, gen, model, rel, type }) => {
    const Author = model('Author', {
      fields: {
        id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
        name: field.column(type.String()),
      },
    }).sql({ table: 'author' });
    const Book = model('Book', {
      fields: {
        id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()),
        title: field.column(type.String()),
        authorId: field.column(type.sql.Char(36)),
      },
      relations: {
        author: rel.belongsTo(Author, { from: 'authorId', to: 'id', optional: true }),
      },
    }).sql({ table: 'book' });
    return { models: { Author, Book } };
  },
);
