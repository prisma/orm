/** What SQLite itself does with a view, which the introspection of views, the runner and the advice about views rest on. A failure here after a new Node.js means that they have to be looked at again. */
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE item (id INTEGER PRIMARY KEY, name TEXT, size REAL, data BLOB, at DATETIME, code VARCHAR(20), bare);
    CREATE TABLE other (id INTEGER PRIMARY KEY, note TEXT);
  `);
});

afterEach(() => db.close());

function columnsOf(view: string): readonly (readonly [unknown, unknown])[] {
  return db
    .prepare('SELECT name, type FROM pragma_table_info(?)')
    .all(view)
    .map(({ name, type }) => [name, type] as const);
}

describe('the type SQLite reports for a view column', () => {
  it.each([
    ['name', 'TEXT'],
    ['at', 'DATETIME'],
    ['code', 'VARCHAR(20)'],
    ['data', 'BLOB'],
    ['(SELECT at FROM item)', 'DATETIME'],
  ])('is that of the table column for %s', (expression, type) => {
    db.exec(`CREATE VIEW v AS SELECT ${expression} AS c FROM item`);
    expect(columnsOf('v')).toEqual([['c', type]]);
  });

  it.each(['count(*)', 'sum(size)', 'max(at)', 'id + 1', "name || ''", 'coalesce(name, name)'])(
    'is empty for %s',
    (expression) => {
      db.exec(`CREATE VIEW v AS SELECT ${expression} AS c FROM item`);
      expect(columnsOf('v')).toEqual([['c', '']]);
    },
  );

  it.each([
    ['integer', 'INT'],
    ['real', 'REAL'],
    ['text', 'TEXT'],
    ['blob', 'BLOB'],
    ['datetime', 'NUM'],
    ['json', 'NUM'],
  ])('is an affinity for a cast to %s', (type, reported) => {
    db.exec(`CREATE VIEW v AS SELECT cast(count(*) AS ${type}) AS c FROM item`);
    expect(columnsOf('v')).toEqual([['c', reported]]);
  });

  it.each([
    'SELECT bare AS c FROM item',
    'SELECT id AS c FROM item UNION ALL SELECT name FROM item',
    "SELECT value AS c FROM json_each('[1]')",
  ])('is BLOB although the column has no type in %s', (sql) => {
    db.exec(`CREATE VIEW v AS ${sql}`);
    expect(columnsOf('v')).toEqual([['c', 'BLOB']]);
  });
});

describe('a change of a table that a view reads', () => {
  const REBUILD = [
    'CREATE TABLE new_item (id INTEGER PRIMARY KEY, name TEXT NOT NULL)',
    'INSERT INTO new_item SELECT id, name FROM item',
    'DROP TABLE item',
    'ALTER TABLE new_item RENAME TO item',
  ];

  beforeEach(() => {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN EXCLUSIVE;');
    db.exec('CREATE VIEW names AS SELECT name FROM item');
  });

  it('is refused at the last statement of a rebuild, whose transaction goes on', () => {
    for (const statement of REBUILD.slice(0, -1)) db.exec(statement);
    expect(() => db.exec(REBUILD.at(-1) ?? '')).toThrow(
      'error in view names: no such table: main.item',
    );
    expect(db.isTransaction).toBe(true);
    expect(() => columnsOf('names')).toThrow('no such table: main.item');
    db.exec('ROLLBACK');
  });

  it('is refused when it drops a column that the view reads', () => {
    expect(() => db.exec('ALTER TABLE item DROP COLUMN name')).toThrow(
      'error in view names after drop column: no such column: name',
    );
    db.exec('ALTER TABLE item DROP COLUMN size');
  });

  it('goes through when it drops the table, and other tables can no longer be renamed or rebuilt', () => {
    db.exec('DROP TABLE item');
    expect(() => columnsOf('names')).toThrow('no such table: main.item');
    for (const change of ['RENAME TO moved', 'RENAME COLUMN note TO text', 'DROP COLUMN note']) {
      expect(() => db.exec(`ALTER TABLE other ${change}`)).toThrow('error in view names: ');
    }
    db.exec('ALTER TABLE other ADD COLUMN added TEXT');
    db.exec('DROP VIEW names');
    db.exec('ALTER TABLE other RENAME TO moved');
  });

  it('is refused when it renames a column to a name that becomes ambiguous in the view', () => {
    db.exec('CREATE VIEW joined AS SELECT size, note FROM item JOIN other ON other.id = item.id');
    expect(() => db.exec('ALTER TABLE item RENAME COLUMN data TO note')).toThrow(
      'error in view joined after rename: ambiguous column name: note',
    );
  });

  it('goes through when it adds a column whose name becomes ambiguous in the view', () => {
    db.exec('CREATE VIEW joined AS SELECT size, note FROM item JOIN other ON other.id = item.id');
    db.exec('ALTER TABLE item ADD COLUMN note TEXT');
    expect(() => columnsOf('joined')).toThrow('ambiguous column name: note');
  });

  it('renames in the view what it renames in the table, and the view column that has no name of its own', () => {
    db.exec('CREATE VIEW named AS SELECT name AS label FROM item');
    db.exec('ALTER TABLE item RENAME COLUMN name TO title');
    db.exec('ALTER TABLE item RENAME TO thing');
    expect(columnsOf('names')).toEqual([['title', 'TEXT']]);
    expect(columnsOf('named')).toEqual([['label', 'TEXT']]);
  });
});

it('creates a view over a table that is missing, and takes names that differ in letter case for one', () => {
  db.exec('CREATE VIEW early AS SELECT id FROM later');
  expect(() => columnsOf('early')).toThrow('no such table: main.later');
  expect(() => db.exec('CREATE VIEW Early AS SELECT 1')).toThrow('view Early already exists');
});

it('runs only the first statement of a string that is prepared', () => {
  db.exec('CREATE VIEW v AS SELECT id FROM item');
  db.prepare('DROP VIEW v; CREATE VIEW v AS SELECT name FROM item').all();
  expect(columnsOf('v')).toEqual([]);
});
