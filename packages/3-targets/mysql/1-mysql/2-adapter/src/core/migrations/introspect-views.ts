import { contractViewNamesByNamespace } from '@internal/family-sql/control';
import { resolveIntrospectedColumnType } from '@internal/family-sql/control-adapter';
import type { DataType } from '@internal/framework-components/codec';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { SqlQueryError } from '@internal/sql-errors';
import {
  type SqlViewColumnIRInput,
  SqlViewIR,
  type SqlViewIRInput,
} from '@internal/sql-schema-ir/types';
import { mysqlBoolean, mysqlDecimal } from '@internal/target-mysql/data-types';
import { quoteIdentifier, quoteLiteral } from '@internal/target-mysql/sql-utils';
import { defineOwn, type MysqlColumnRow } from './introspection';

type Driver = Pick<SqlControlDriverInstance<string>, 'query'>;

/** The type of a view's column in MySQL's form, from the type the catalog reports and the data type declared for the column, if any. */
export type MysqlViewColumnType = (
  reported: string,
  declaredDataType: string | undefined,
) => string;

type DeclaredViewColumnType = (view: string, column: string) => string | undefined;

type Loose = Readonly<Record<string, unknown>>;

function child(value: unknown, key: string): Loose | undefined {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
  const found: unknown = Reflect.get(value, key);
  return typeof found === 'object' && found !== null
    ? Object.fromEntries(Object.entries(found))
    : undefined;
}

/** The data types a contract, of whatever form introspection is given, declares for the columns of its views. */
function declaredViewColumnTypes(contract: unknown): DeclaredViewColumnType {
  const namespaces = child(child(contract, 'storage'), 'namespaces') ?? {};
  return (view, column) => {
    for (const namespace of Object.values(namespaces)) {
      const declared = child(child(child(child(namespace, 'entries'), 'view'), view), 'columns');
      const dataType = child(declared, column)?.['dataType'];
      if (typeof dataType === 'string') return dataType;
    }
    return undefined;
  };
}

/**
 * Reads the views that the contract declares, and no others: Prisma never mentions a view nobody declared. The server compares the names, so a view is found on a server that ignores letter case too. MySQL and MariaDB keep a view whose table or column is gone and leave its columns out of the catalog, so the server also prepares a `SELECT` from each view, which reads nothing.
 */
export async function introspectDeclaredViews(
  driver: Driver,
  contract: unknown,
  columns: readonly MysqlColumnRow[],
  dataTypes: readonly DataType[],
  viewColumnType: MysqlViewColumnType = (reported) => reported,
): Promise<Readonly<Record<string, SqlViewIR>>> {
  const declaredType = declaredViewColumnTypes(contract);
  const views: Record<string, SqlViewIR> = {};
  for (const name of [...contractViewNamesByNamespace(contract).values()].flat()) {
    const { rows } = await driver.query<{ name: string; type: string }>(
      'SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
      [name],
    );
    const [found] = rows;
    if (found === undefined) continue;
    if (found.type !== 'VIEW') {
      const kind = found.type === 'BASE TABLE' ? 'table' : found.type.toLowerCase();
      const occupiedBy = found.name === name ? kind : `${kind} "${found.name}"`;
      defineOwn(views, name, new SqlViewIR({ name, columns: {}, occupiedBy }));
      continue;
    }
    const refused = await probe(driver, name);
    const viewColumns: Record<string, SqlViewColumnIRInput> = {};
    for (const row of columns.filter(({ table_name }) => table_name === found.name)) {
      const column = row.column_name;
      const declared = declaredType(name, column);
      const reported = viewColumnType(row.column_type, declared);
      defineOwn(viewColumns, column, viewColumnOf(column, reported, declared, dataTypes));
    }
    defineOwn(
      views,
      name,
      new SqlViewIR({ name, columns: refused === undefined ? viewColumns : {}, ...refused }),
    );
  }
  return views;
}

const PROBE = 'prisma_view_probe';

/** The server's error numbers that say nothing about the view it was asked to read: no right to the database, the table or a column, and no room for another prepared statement. */
const SAYS_NOTHING_ABOUT_THE_VIEW: ReadonlySet<unknown> = new Set([1044, 1142, 1143, 1461]);

/** Why the server doesn't read a view, or doesn't let Prisma find out; `undefined` for a view that works. */
async function probe(
  driver: Driver,
  view: string,
): Promise<Pick<SqlViewIRInput, 'unreadable' | 'unchecked'> | undefined> {
  const select = `SELECT * FROM ${quoteIdentifier(view)}`;
  try {
    await driver.query(`PREPARE ${PROBE} FROM ${quoteLiteral(select)}`);
  } catch (error) {
    if (!SqlQueryError.is(error)) throw error;
    const reason = error.message.replace(/\.$/, '');
    return SAYS_NOTHING_ABOUT_THE_VIEW.has(serverErrorNumber(error))
      ? { unchecked: reason }
      : { unreadable: reason };
  }
  await driver.query(`DEALLOCATE PREPARE ${PROBE}`);
  return undefined;
}

/** The server's error number, which the driver keeps on the cause of the error it reports. */
function serverErrorNumber({ cause }: SqlQueryError): unknown {
  return typeof cause === 'object' && cause !== null ? Reflect.get(cause, 'errno') : undefined;
}

const COMPUTED_BOOLEAN = /^(?:tinyint|int|bigint)$/i;
const DECIMAL = /^decimal\((\d+),(\d+)\)$/i;

/** A column of a view with the type the server reports. A computed boolean, such as `a > b`, is an `int` or a `bigint` there, and no cast gives a `tinyint(1)`, so these match a declared boolean, whose codec refuses any value but 0 and 1. A decimal may have more digits after the point than a field can state. */
function viewColumnOf(
  name: string,
  reported: string,
  declaredType: string | undefined,
  dataTypes: readonly DataType[],
): SqlViewColumnIRInput {
  const text =
    declaredType === mysqlBoolean.id && COMPUTED_BOOLEAN.test(reported) ? 'tinyint(1)' : reported;
  const reportedType = { text, kind: undefined, schema: undefined, name: undefined };
  const resolved = resolveIntrospectedColumnType(reportedType, dataTypes);
  const [, precision, scale] = DECIMAL.exec(text) ?? [];
  return {
    name,
    typeText: text,
    reportedType,
    ...(resolved.storedType === undefined && precision !== undefined && scale !== undefined
      ? {
          storedType: mysqlDecimal,
          storedTypeParams: { precision: Number(precision), scale: Number(scale) },
        }
      : resolved),
  };
}
