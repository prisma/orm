import {
  defineContract,
  field,
  model,
  mysql8_4,
  mysqlDriver,
  rel,
} from '@internal/mysql/contract-builder';
import mysql from '@internal/mysql/runtime';
import { describeOrmOrderByCount } from '../suites/orm-order-by-count';
import { mysqlLiveServer } from './server';

const int = { codecId: 'mysql/int@1' } as const;
const WriterBase = model('Writer', {
  fields: { id: field.column(int).id(), name: field.column({ codecId: 'mysql/text@1' }) },
});
const Book = model('Book', {
  fields: { id: field.column(int).id(), writerId: field.column(int), pages: field.column(int) },
}).sql({ table: 'Book' });
const Writer = WriterBase.relations({ books: rel.hasMany(() => Book, { by: 'writerId' }) }).sql({
  table: 'Writer',
});
const contract = defineContract({
  requiredCapabilities: [...mysql8_4, ...mysqlDriver],
  models: { Writer, Book },
});

describeOrmOrderByCount(mysqlLiveServer, async (url, middleware) => {
  await using db = mysql({ contract, url, verifyContractSignature: false, middleware });
  const { Writer: writers } = db.orm;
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
  ];
});
