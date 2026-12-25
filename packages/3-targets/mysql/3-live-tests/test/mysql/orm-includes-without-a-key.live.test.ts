import { mysql8_4 } from '@internal/mysql/contract-builder';
import { mysqlWithoutAKey } from '../fixtures/mysql/without-a-key';
import { describeOrmIncludesWithoutAKey } from '../suites/orm-includes-without-a-key';
import { mysqlLiveServer } from './server';

const oneQueryIncludes: readonly string[] = [
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
];

describeOrmIncludesWithoutAKey(mysqlLiveServer, {
  'one query': (url) => mysqlWithoutAKey(url, mysql8_4),
  'one query per relation': (url) =>
    mysqlWithoutAKey(
      url,
      mysql8_4.filter((key) => !oneQueryIncludes.includes(key)),
    ),
});
