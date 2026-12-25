import { mysql8_4 } from '@internal/mysql/contract-builder';
import { mysqlWithViews } from '../fixtures/mysql/with-views';
import { describeViewReads } from '../suites/view-reads';
import { mysqlLiveServer } from './server';

const oneQueryIncludes: readonly string[] = [
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
];

describeViewReads(mysqlLiveServer, {
  'one query': (url) => mysqlWithViews(url, mysql8_4),
  'one query per relation': (url) =>
    mysqlWithViews(
      url,
      mysql8_4.filter((capability) => !oneQueryIncludes.includes(capability)),
    ),
});
