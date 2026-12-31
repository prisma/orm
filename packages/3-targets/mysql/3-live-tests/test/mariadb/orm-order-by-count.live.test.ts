import {
  defineContract,
  field,
  mariadb10_11,
  mariadbDriver,
  model,
  rel,
} from '@internal/mariadb/contract-builder';
import mariadb from '@internal/mariadb/runtime';
import { describeOrmOrderByCount } from '../suites/orm-order-by-count';
import { mariadbLiveServer } from './server';

const int = { codecId: 'mysql/int@1' } as const;
const WriterBase = model('Writer', {
  fields: { id: field.column(int).id(), name: field.column({ codecId: 'mysql/text@1' }) },
});
const BookBase = model('Book', {
  fields: { id: field.column(int).id(), writerId: field.column(int), pages: field.column(int) },
});
const Review = model('Review', {
  fields: { id: field.column(int).id(), bookId: field.column(int) },
}).sql({ table: 'Review' });
const Book = BookBase.relations({ reviews: rel.hasMany(() => Review, { by: 'bookId' }) }).sql({
  table: 'Book',
});
const Writer = WriterBase.relations({ books: rel.hasMany(() => Book, { by: 'writerId' }) }).sql({
  table: 'Writer',
});
const GenreBase = model('Genre', {
  fields: { code: field.column({ codecId: 'mysql/text@1' }).id() },
});
const Use = model('Use', {
  fields: { id: field.column(int).id(), genre: field.column({ codecId: 'mysql/text@1' }) },
}).sql({ table: 'Use' });
const Genre = GenreBase.relations({ uses: rel.hasMany(() => Use, { by: 'genre' }) }).sql({
  table: 'Genre',
});
const contract = defineContract({
  requiredCapabilities: [...mariadb10_11, ...mariadbDriver],
  models: { Writer, Book, Review, Genre, Use },
});

describeOrmOrderByCount(mariadbLiveServer, 4, async (url, middleware) => {
  await using db = mariadb({ contract, url, verifyContractSignature: false, middleware });
  const { Writer: writers, Genre: genres } = db.orm;
  return [
    await writers
      .where((w) => w.id.gt(2))
      .orderBy([(w) => w.books.count((b) => b.pages.gt(3)).desc(), (w) => w.id.asc()])
      .limit(5)
      .all(),
    await writers
      .orderBy([(w) => w.books.count().asc(), (w) => w.id.asc()])
      .include('books', (books) => books.orderBy((b) => b.pages.desc()).orderBy((b) => b.id.asc()))
      .all(),
    await genres.orderBy([(g) => g.uses.count().desc(), (g) => g.code.asc()]).all(),
    await writers
      .orderBy((w) => w.id.asc())
      .include('books', (books) =>
        books.orderBy([(b) => b.reviews.count().desc(), (b) => b.id.asc()]),
      )
      .all(),
  ];
});
