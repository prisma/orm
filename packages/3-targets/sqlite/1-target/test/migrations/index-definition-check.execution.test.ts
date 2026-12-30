import { DatabaseSync } from 'node:sqlite';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { describe, expect, it } from 'vitest';
import { indexDefinitionCheck } from '../../src/core/migrations/operations/structure-checks';

function holds(createIndexSql: string, columns: readonly IndexColumn[]): boolean {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE "t" ("a" INTEGER, "b" INTEGER, "c" INTEGER)');
    db.exec(createIndexSql);
    const check = indexDefinitionCheck('t', 't_idx', columns, false);
    return Object.values(db.prepare(check.sql).get() ?? {})[0] === 1;
  } finally {
    db.close();
  }
}

const DESCENDING = 'CREATE INDEX "t_idx" ON "t" ("a", "b" DESC)';
const ASCENDING = 'CREATE INDEX "t_idx" ON "t" ("a", "b")';

describe('indexDefinitionCheck on SQLite', () => {
  it('holds for each column with the direction the index was created with', () => {
    expect({
      descending: holds(DESCENDING, ['a', { name: 'b', direction: 'desc' }]),
      ascending: holds(ASCENDING, ['a', 'b']),
      ascendingWritten: holds(ASCENDING, [
        { name: 'a', direction: 'asc' },
        { name: 'b', direction: 'asc' },
      ]),
    }).toEqual({ descending: true, ascending: true, ascendingWritten: true });
  });

  it('fails for a column whose direction differs from the index', () => {
    expect({
      expectedAscending: holds(DESCENDING, ['a', 'b']),
      expectedAscendingWritten: holds(DESCENDING, ['a', { name: 'b', direction: 'asc' }]),
      expectedDescending: holds(ASCENDING, ['a', { name: 'b', direction: 'desc' }]),
    }).toEqual({
      expectedAscending: false,
      expectedAscendingWritten: false,
      expectedDescending: false,
    });
  });

  it('fails for other columns or another column order', () => {
    expect({
      otherOrder: holds(ASCENDING, ['b', 'a']),
      fewer: holds(ASCENDING, ['a']),
    }).toEqual({ otherOrder: false, fewer: false });
  });

  it('describes the columns with the direction each states', () => {
    expect(
      indexDefinitionCheck('t', 't_idx', ['a', { name: 'b', direction: 'desc' }], false)
        .description,
    ).toBe('verify index "t_idx" on "t" covers (a, b DESC)');
  });
});
