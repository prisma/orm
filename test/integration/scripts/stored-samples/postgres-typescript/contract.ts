import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

/** `Book.author` is optional over the required `Book.authorId`, because no foreign key guarantees the author. `Shelf` is read from a view, which the migration creates. */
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
    const Shelf = model('Shelf', {
      fields: {
        authorId: field.column(type.sql.Char(36)).unique(),
        books: field.column(type.BigInt()),
      },
      relations: {
        author: rel.belongsTo(Author, { from: 'authorId', to: 'id', optional: true }),
      },
    }).sql({ view: 'shelf' });
    return { models: { Author, Book, Shelf } };
  },
);
