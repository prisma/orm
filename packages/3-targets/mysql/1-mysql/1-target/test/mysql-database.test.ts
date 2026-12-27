import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { type MysqlDatabase, mysqlCreateNamespace } from '../src/core/mysql-database';

const roleColumn = (typeParams?: Record<string, unknown>) => ({
  dataType: 'mysql/enum',
  codecId: 'mysql/enum@1',
  nullable: false,
  ...(typeParams === undefined ? {} : { typeParams }),
  valueSet: {
    plane: 'storage',
    entityKind: 'valueSet',
    namespaceId: UNBOUND_NAMESPACE_ID,
    entityName: 'Role',
  },
});

const userTable = (role: unknown) => ({
  columns: {
    id: { dataType: 'mysql/int', codecId: 'mysql/int@1', nullable: false },
    role,
  },
  primaryKey: { columns: ['id'] },
  uniques: [],
  indexes: [],
  foreignKeys: [],
});

const valueSet = { Role: { kind: 'valueSet', values: ['USER', 'ADMIN'] } };

function columnsOf(database: MysqlDatabase) {
  return JSON.parse(JSON.stringify(database.table['User']?.columns));
}

describe('mysqlCreateNamespace', () => {
  it.each([
    ['mysql/datetime', 'mysql/datetime@1'],
    ['mysql/datetime', 'mysql/datetime-temporal@1'],
    ['mysql/datetime', 'mysql/datetime-string@1'],
    ['mysql/timestamp', 'mysql/timestamp-date@1'],
    ['mysql/timestamp', 'mysql/timestamp-temporal@1'],
    ['mysql/timestamp', 'mysql/timestamp-string@1'],
    ['mysql/time', 'mysql/time-string@1'],
    ['mysql/time', 'mysql/time-temporal@1'],
  ])(
    'writes precision 0, the fraction digits MySQL gives a bare %s, into a %s column that names none',
    (dataType, codecId) => {
      const database = mysqlCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: { User: userTable({ dataType, codecId, nullable: false }) } },
      });
      expect(columnsOf(database).role.typeParams).toEqual({ precision: 0 });
    },
  );

  it('keeps the precision a date and time column names, and leaves other columns alone', () => {
    const database = mysqlCreateNamespace({
      id: UNBOUND_NAMESPACE_ID,
      entries: {
        table: {
          User: userTable({
            dataType: 'mysql/time',
            codecId: 'mysql/time-string@1',
            nullable: false,
            typeParams: { precision: 3 },
          }),
        },
      },
    });
    expect(columnsOf(database)).toMatchObject({
      id: { codecId: 'mysql/int@1' },
      role: { typeParams: { precision: 3 } },
    });
    expect(columnsOf(database).id.typeParams).toBeUndefined();
  });

  const decimalColumn = (typeParams?: Record<string, unknown>, defaultValue?: string) => ({
    dataType: 'mysql/decimal',
    codecId: 'mysql/decimal@1',
    nullable: false,
    ...(typeParams === undefined ? {} : { typeParams }),
    ...(defaultValue === undefined ? {} : { default: { kind: 'literal', value: defaultValue } }),
  });

  it.each([
    ['no type parameters', undefined, { precision: 10, scale: 0 }],
    ['a precision alone', { precision: 12 }, { precision: 12, scale: 0 }],
    ['a precision and a scale', { precision: 12, scale: 4 }, { precision: 12, scale: 4 }],
  ])(
    'writes the precision and scale MySQL gives a decimal column with %s',
    (_written, typeParams, filled) => {
      const database = mysqlCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: { User: userTable(decimalColumn(typeParams)) } },
      });
      expect(columnsOf(database).role.typeParams).toEqual(filled);
    },
  );

  it.each([
    [undefined, '12.0', '12'],
    [undefined, '0.0', '0'],
    [undefined, '-12', '-12'],
    [{ precision: 12 }, '12.000', '12'],
  ])(
    'writes the default of a decimal column with %j as the column it fills prints it: %s is %s',
    (typeParams, written, printed) => {
      const database = mysqlCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: { User: userTable(decimalColumn(typeParams, written)) } },
      });
      expect(columnsOf(database).role.default).toEqual({ kind: 'literal', value: printed });
    },
  );

  it('writes an enum column’s members into its type parameters in declared order', () => {
    const database = mysqlCreateNamespace({
      id: UNBOUND_NAMESPACE_ID,
      entries: { table: { User: userTable(roleColumn()) }, valueSet },
    });
    expect(columnsOf(database)).toEqual({
      id: { dataType: 'mysql/int', codecId: 'mysql/int@1', nullable: false, many: false },
      role: { ...roleColumn({ values: ['USER', 'ADMIN'] }), many: false },
    });
  });

  it('accepts members a column already lists when they equal its value set’s', () => {
    const database = mysqlCreateNamespace({
      id: UNBOUND_NAMESPACE_ID,
      entries: {
        table: { User: userTable(roleColumn({ values: ['USER', 'ADMIN'] })) },
        valueSet,
      },
    });
    expect(columnsOf(database).role.typeParams).toEqual({ values: ['USER', 'ADMIN'] });
  });

  it('refuses members a column lists that differ from its value set’s', () => {
    expect(() =>
      mysqlCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: { User: userTable(roleColumn({ values: ['ADMIN'] })) }, valueSet },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.TYPE_PARAMS_INVALID',
        meta: {
          table: 'User',
          column: 'role',
          columnValues: ['ADMIN'],
          valueSetValues: ['USER', 'ADMIN'],
        },
      }),
    );
  });

  it('refuses members a column lists in a different order from its value set', () => {
    expect(() =>
      mysqlCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: {
          table: { User: userTable(roleColumn({ values: ['ADMIN', 'USER'] })) },
          valueSet,
        },
      }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.TYPE_PARAMS_INVALID' }));
  });

  it('refuses an enum column with no enum to take members from', () => {
    expect(() =>
      mysqlCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: { User: userTable(roleColumn()) } },
      }),
    ).toThrow(/Column "User"."role" is a native enum column but has no enum/);
  });

  it('refuses any namespace but the unbound one', () => {
    expect(() => mysqlCreateNamespace({ id: 'app', entries: { table: {} } })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.NAMESPACE_INVALID',
        message:
          'MySQL and MariaDB do not support namespaces, but the contract puts a model in namespace "app".',
        nextActions: [{ kind: 'user-choice', label: 'Remove `namespace` from the model.' }],
        meta: { received: 'app' },
      }),
    );
  });

  it('refuses an expression index', () => {
    expect(() =>
      mysqlCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: {
          table: {
            User: {
              ...userTable({ dataType: 'mysql/int', codecId: 'mysql/int@1', nullable: false }),
              indexes: [{ name: 'by_lower', expression: 'lower(email)', unique: false }],
            },
          },
        },
      }),
    ).toThrow(/expression or partial indexes/);
  });

  it('addresses tables unqualified, with backticks', () => {
    const database = mysqlCreateNamespace({ id: UNBOUND_NAMESPACE_ID, entries: { table: {} } });
    expect({
      kind: database.kind,
      qualifier: database.qualifier(),
      table: database.qualifyTable('my`table'),
      isUnbound: database.isUnbound,
    }).toEqual({ kind: 'mysql-namespace', qualifier: '', table: '`my``table`', isUnbound: true });
  });
});
