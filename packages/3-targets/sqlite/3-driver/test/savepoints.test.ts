import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { SqliteConnectionImpl } from '../src/sqlite-driver';

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items (value INTEGER)');
  const connection = new SqliteConnectionImpl(db);
  const values = () => db.prepare('SELECT value FROM items ORDER BY value').all();
  const insert = (tx: { execute(r: { sql: string }): Promise<unknown> }, value: number) =>
    tx.execute({ sql: `INSERT INTO items VALUES (${value})` });
  return { db, connection, values, insert };
}

describe('SQLite savepoints', () => {
  it('keeps the work of a released savepoint', async () => {
    const { connection, values, insert } = setup();
    const tx = await connection.beginTransaction();
    await insert(tx, 1);
    const sp = await tx.savepoint('sp_1');
    await insert(sp, 2);
    await sp.commit();
    await tx.commit();
    expect(values()).toEqual([{ value: 1 }, { value: 2 }]);
  });

  it('loses the work of a rolled-back savepoint and commits the rest', async () => {
    const { connection, values, insert } = setup();
    const tx = await connection.beginTransaction();
    await insert(tx, 1);
    const sp = await tx.savepoint('sp_1');
    await insert(sp, 2);
    await sp.rollback();
    await insert(tx, 3);
    await tx.commit();
    expect(values()).toEqual([{ value: 1 }, { value: 3 }]);
  });

  it('nests a savepoint inside a savepoint', async () => {
    const { db, connection, values, insert } = setup();
    const exec = vi.spyOn(db, 'exec');
    const tx = await connection.beginTransaction();
    const outer = await tx.savepoint('outer_sp');
    await insert(outer, 1);
    const inner = await outer.savepoint('inner_sp');
    await insert(inner, 2);
    await inner.rollback();
    await insert(outer, 3);
    await outer.commit();
    await tx.commit();
    expect(values()).toEqual([{ value: 1 }, { value: 3 }]);
    expect(exec.mock.calls).toEqual([
      ['BEGIN'],
      ['SAVEPOINT outer_sp'],
      ['SAVEPOINT inner_sp'],
      ['ROLLBACK TO SAVEPOINT inner_sp'],
      ['RELEASE SAVEPOINT outer_sp'],
      ['COMMIT'],
    ]);
  });

  describe.each([
    ['INSERT', 'INSERT INTO items VALUES (4), (5) RETURNING value', [4, 5]],
    [
      'WITH … INSERT',
      'WITH s(v) AS (VALUES (4), (5)) INSERT INTO items SELECT v FROM s\nreturning value',
      [4, 5],
    ],
    ['UPDATE', 'UPDATE items SET value = value + 10 RETURNING value', [11, 12]],
    ['DELETE', 'DELETE FROM items RETURNING value', [1, 2]],
    [
      'a comment and a quoted name directly around',
      'UPDATE items SET "value"="value"+10/**/RETURNING"value"',
      [11, 12],
    ],
    [
      'a placeholder directly before',
      'UPDATE items SET value = value + 10 WHERE value < ?1RETURNING value',
      [11, 12],
    ],
  ])('while the rows of %s … RETURNING are being read', (_, sql, expected) => {
    async function startReading() {
      const { connection, insert } = setup();
      const tx = await connection.beginTransaction();
      await insert(tx, 1);
      await insert(tx, 2);
      const outer = await tx.savepoint('sp_1');
      const reading = outer
        .query<{ value: number }>({
          sql,
          params: sql.includes('?1') ? [3] : [],
        })
        [Symbol.asyncIterator]();
      const { value: first } = await reading.next();
      const restOfRows = async () => [first, (await reading.next()).value, await reading.next()];
      return { tx, outer, restOfRows };
    }
    const allRows = [...expected.map((value) => ({ value })), { done: true, value: undefined }];

    it('opens a savepoint, and keeps the rows when that rolls back', async () => {
      const { outer, restOfRows } = await startReading();
      await (await outer.savepoint('sp_2')).rollback();
      expect(await restOfRows()).toEqual(allRows);
    });

    it('releases the savepoint the write runs in, and commits', async () => {
      const { tx, outer, restOfRows } = await startReading();
      await outer.commit();
      await tx.commit();
      expect(await restOfRows()).toEqual(allRows);
    });

    it('rolls the savepoint the write runs in back', async () => {
      const { tx, outer, restOfRows } = await startReading();
      await outer.rollback();
      await tx.commit();
      expect(await restOfRows()).toEqual(allRows);
    });
  });

  it('reads the rows of a SELECT one at a time', async () => {
    const { db, connection } = setup();
    db.exec('INSERT INTO items VALUES (1)');
    const values: unknown[] = [];
    for await (const row of connection.query<{ value: number }>({
      sql: 'SELECT value FROM items',
    })) {
      values.push(row.value);
      if (row.value < 3) db.exec(`INSERT INTO items VALUES (${row.value + 1})`);
    }
    expect(values).toEqual([1, 2, 3]);
  });

  it.each([
    ['a column whose name contains the word', 'SELECT value AS returning_customer FROM items'],
    ['a quoted column of that name', 'SELECT value AS "returning" FROM items'],
    ['a string', "SELECT value AS n, 'it''s returning' AS note FROM items"],
    ['comments', '/* returning */ SELECT value AS n FROM items -- returning'],
    [
      'a read that starts with WITH',
      'WITH s AS (SELECT value AS [returning], 1 AS `returning` FROM items) SELECT * FROM s',
    ],
  ])('reads a SELECT one row at a time that has RETURNING only in %s', async (_, sql) => {
    const { db, connection } = setup();
    db.exec('INSERT INTO items VALUES (1)');
    let rows = 0;
    for await (const _row of connection.query({ sql })) {
      rows += 1;
      if (rows < 3) db.exec('INSERT INTO items VALUES (1)');
    }
    expect(rows).toBe(3);
  });
});
