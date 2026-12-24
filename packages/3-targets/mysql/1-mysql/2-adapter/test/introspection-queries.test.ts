import { describe, expect, it } from 'vitest';
import { readMysqlCatalog } from '../src/core/migrations/introspection-queries';
import { recordingDriver } from './helpers';

const fooCreate = `CREATE TABLE \`Foo\` (
  \`id\` int NOT NULL,
  \`x\` varchar(1) NOT NULL DEFAULT 0xF09F8CB1,
  \`q\` varchar(4) NOT NULL DEFAULT '?',
  \`mixed\` varchar(8) NOT NULL DEFAULT 0x61F09F8CB162,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

function catalogDriver(options: {
  readonly columns: readonly Record<string, unknown>[];
  readonly createTable?: string;
}) {
  return recordingDriver((sql) => {
    if (sql.includes('information_schema.TABLES')) return [{ table_name: 'Foo' }];
    if (sql.includes('information_schema.COLUMNS')) return options.columns;
    if (sql.startsWith('SHOW CREATE TABLE')) {
      return [{ Table: 'Foo', 'Create Table': options.createTable ?? fooCreate }];
    }
    return [];
  });
}

const column = (
  name: string,
  columnDefault: string | null,
  extra = '',
): Record<string, unknown> => ({
  table_name: 'Foo',
  column_name: name,
  ordinal_position: '1',
  column_default: columnDefault,
  is_nullable: 'NO',
  column_type: 'varchar(8)',
  extra,
});

describe('MySQL catalog column defaults', () => {
  it('reads a 4-byte character default that information_schema reports as ?', async () => {
    const driver = catalogDriver({
      columns: [column('id', null), column('x', '?'), column('q', '?'), column('mixed', 'a?b')],
    });
    const catalog = await readMysqlCatalog(driver);
    expect({
      defaults: catalog.columns.map((row) => [row.column_name, row.column_default]),
      showedCreate: driver.statements.some((sql) => sql.startsWith('SHOW CREATE TABLE')),
    }).toEqual({
      defaults: [
        ['id', null],
        ['x', '🌱'],
        ['q', '?'],
        ['mixed', 'a🌱b'],
      ],
      showedCreate: true,
    });
  });

  it('does not ask for SHOW CREATE TABLE when no literal default contains ?', async () => {
    const driver = catalogDriver({
      columns: [column('id', null), column('y', '日')],
    });
    const catalog = await readMysqlCatalog(driver);
    expect({
      defaults: catalog.columns.map((row) => [row.column_name, row.column_default]),
      showedCreate: driver.statements.some((sql) => sql.startsWith('SHOW CREATE TABLE')),
    }).toEqual({
      defaults: [
        ['id', null],
        ['y', '日'],
      ],
      showedCreate: false,
    });
  });
});
