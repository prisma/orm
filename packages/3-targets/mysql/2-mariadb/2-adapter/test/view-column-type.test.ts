import { expect, it } from 'vitest';
import { mariadbViewColumnType } from '../src/core/migrations/catalog';

it.each([
  ['datetime(3) /* mariadb-5.3 */', 'mysql/datetime', 'datetime(3)'],
  ['time /* mariadb-5.3 */', undefined, 'time'],
  ['longtext', 'mysql/json', 'json'],
  ['varchar(25)', 'mysql/json', 'json'],
  ['longtext', 'sql/raw', 'longtext'],
  ['varchar(25)', undefined, 'varchar(25)'],
  ['int', 'mysql/json', 'int'],
  ['longblob', 'mysql/json', 'longblob'],
])('%s, declared as %s, is %s', (reported, declared, expected) => {
  expect(mariadbViewColumnType(reported, declared)).toBe(expected);
});
