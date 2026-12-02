import { describe, expect, it } from 'vitest';
import {
  sqliteDependentsAnnotations,
  sqliteTableDependents,
} from '../../src/contract-free/table-dependents';

describe('sqliteDependentsAnnotations', () => {
  it('lists the columns a trigger on the table names in its UPDATE OF list apart from the rest', () => {
    expect(
      sqliteDependentsAnnotations(
        'users',
        ['id', 'n', 'email'],
        [
          {
            type: 'trigger',
            name: 'users_touch',
            tbl_name: 'users',
            sql: 'CREATE TRIGGER users_touch AFTER UPDATE OF n, "email" ON users BEGIN INSERT INTO logs VALUES (new.email); END',
          },
        ],
      ),
    ).toEqual({
      sqlite: {
        dependents: [
          {
            kind: 'trigger',
            name: 'users_touch',
            onTable: true,
            columns: ['email'],
            updateOf: ['n', 'email'],
          },
        ],
      },
    });
  });
});

describe('sqliteTableDependents', () => {
  it('reads none from a table with no sqlite dependents', () => {
    expect(sqliteTableDependents(undefined)).toEqual([]);
    expect(sqliteTableDependents({ other: { dependents: 1 } })).toEqual([]);
  });

  it('throws when the annotation does not have the shape introspection writes', () => {
    expect(() =>
      sqliteTableDependents({ sqlite: { dependents: [{ kind: 'view', name: 'v' }] } }),
    ).toThrow('does not have the shape introspection writes');
  });
});
