import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { freezeNode, hydrateNamespaceEntities } from '@internal/framework-components/ir';
import { tableEntityKind } from '@internal/sql-contract/entity-kinds';
import {
  SqlNamespaceBase,
  type SqlNamespaceEntries,
  type SqlNamespaceInput,
  type StorageTable,
} from '@internal/sql-contract/types';
import { blindCast } from '@internal/utils/casts';
import { MYSQL_ENUM_CODEC_ID } from './codec-ids';
import {
  mysqlDatetime,
  mysqlDecimal,
  mysqlDecimalColumnAsCreated,
  mysqlTime,
  mysqlTimestamp,
} from './data-types';
import { mysqlError } from './errors';
import { quoteIdentifier } from './sql-utils';

const MYSQL_NAMESPACE_KIND = 'mysql-namespace' as const;

/**
 * The MySQL database a connection uses, as the contract's one namespace. Tables are addressed unqualified, so the contract runs against whichever database the connection names.
 */
export class MysqlDatabase extends SqlNamespaceBase {
  declare readonly kind: string;

  readonly id: string;
  readonly entries: SqlNamespaceEntries;

  constructor(input: SqlNamespaceInput) {
    super();
    this.id = input.id;
    const dispatched = hydrateNamespaceEntities(
      input.entries,
      new Map([['table', tableEntityKind]]),
      'carry',
    );
    this.entries = Object.freeze(
      blindCast<
        SqlNamespaceEntries,
        'the table-only descriptor map hydrates table entries to StorageTable and carries every other kind as it is, which SqlNamespaceEntries describes'
      >(dispatched),
    );
    Object.defineProperty(this, 'kind', {
      value: MYSQL_NAMESPACE_KIND,
      writable: false,
      enumerable: false,
      configurable: true,
    });
    freezeNode(this);
  }

  get table(): Readonly<Record<string, StorageTable>> {
    return this.entries.table ?? Object.freeze({});
  }

  qualifier(): string {
    return '';
  }

  qualifyTable(tableName: string): string {
    return quoteIdentifier(tableName);
  }
}

type Loose = Readonly<Record<string, unknown>>;

function isLoose(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null;
}

function enumMembersOf(
  namespace: SqlNamespaceInput,
  tableName: string,
  columnName: string,
  column: Loose,
): readonly string[] {
  const subject = `Column "${tableName}"."${columnName}"`;
  const ref = column['valueSet'];
  const valueSetName =
    isLoose(ref) && ref['namespaceId'] === namespace.id ? ref['entityName'] : undefined;
  const valueSet =
    typeof valueSetName === 'string' ? namespace.entries['valueSet']?.[valueSetName] : undefined;
  const values = isLoose(valueSet) ? valueSet['values'] : undefined;
  if (!Array.isArray(values) || !values.every((value) => typeof value === 'string')) {
    throw mysqlError(
      'CONTRACT.TYPE_PARAMS_INVALID',
      `${subject} is a native enum column but has no enum whose text members it can list.`,
      {
        why: 'A native enum column on MySQL and MariaDB is written with its members, which come from the enum that types the column.',
        fix: 'Type the column with a PSL enum or an enumType() whose members are text.',
        meta: { table: tableName, column: columnName },
      },
    );
  }
  return values;
}

function isEnumColumn(column: unknown): column is Loose {
  return isLoose(column) && column['codecId'] === MYSQL_ENUM_CODEC_ID;
}

function sameMembers(left: readonly unknown[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function enumColumnWithMembers(
  namespace: SqlNamespaceInput,
  tableName: string,
  columnName: string,
  column: Loose,
): Loose {
  const typeParams = isLoose(column['typeParams']) ? column['typeParams'] : {};
  const values = enumMembersOf(namespace, tableName, columnName, column);
  const listed = typeParams['values'];
  if (listed !== undefined && !(Array.isArray(listed) && sameMembers(listed, values))) {
    throw mysqlError(
      'CONTRACT.TYPE_PARAMS_INVALID',
      `Column "${tableName}"."${columnName}" lists enum members that differ from the members of the enum that types it.`,
      {
        why: 'An enum column on MySQL and MariaDB takes its members from its enum, in the order the enum declares them, so the database and the contract enforce the same members.',
        fix: 'Remove the column’s own members, or make them equal the enum’s members in the same order.',
        meta: {
          table: tableName,
          column: columnName,
          columnValues: listed,
          valueSetValues: values,
        },
      },
    );
  }
  return { ...column, typeParams: { ...typeParams, values } };
}

/** The data types whose bare column type holds whole seconds. */
const PRECISION_DATA_TYPES: ReadonlySet<unknown> = new Set([
  mysqlDatetime.id,
  mysqlTimestamp.id,
  mysqlTime.id,
]);

function isUnwrittenPrecisionColumn(column: unknown): column is Loose {
  if (!isLoose(column) || !PRECISION_DATA_TYPES.has(column['dataType'])) return false;
  const typeParams = column['typeParams'];
  return !isLoose(typeParams) || typeParams['precision'] === undefined;
}

/** A `datetime`, `timestamp` or `time` column with no precision written records 0, the fraction digits MySQL gives the bare type, so its codec writes a value MySQL does not round; a codec reference with no precision is a raw parameter's, which is written whole. */
function withZeroPrecision(column: Loose): Loose {
  const typeParams = isLoose(column['typeParams']) ? column['typeParams'] : {};
  return { ...column, typeParams: { ...typeParams, precision: 0 } };
}

function isUnwrittenDecimalColumn(column: unknown): column is Loose {
  if (!isLoose(column) || column['dataType'] !== mysqlDecimal.id) return false;
  const typeParams = column['typeParams'];
  return (
    !isLoose(typeParams) ||
    typeParams['precision'] === undefined ||
    typeParams['scale'] === undefined
  );
}

/** A `decimal` column with no precision or no scale written records the column the server makes of it, `decimal(10,0)` for neither and a scale of 0 for a precision alone, and its default is written as that column prints it; a codec reference with no precision is a raw parameter's or an aggregate's, of no column. */
function withDecimalColumnParams(column: Loose): Loose {
  const typeParams = mysqlDecimalColumnAsCreated(
    isLoose(column['typeParams']) ? column['typeParams'] : {},
  );
  const columnDefault = column['default'];
  if (!isLoose(columnDefault) || typeof columnDefault['value'] !== 'string') {
    return { ...column, typeParams };
  }
  const printed = mysqlDecimal.toContract(
    mysqlDecimal.valueFrom(columnDefault['value'], typeParams),
  );
  return { ...column, typeParams, default: { ...columnDefault, value: printed } };
}

function withFilledColumnParams(
  namespace: SqlNamespaceInput,
  tableName: string,
  columnName: string,
  column: unknown,
): unknown {
  if (isEnumColumn(column)) return enumColumnWithMembers(namespace, tableName, columnName, column);
  if (isUnwrittenPrecisionColumn(column)) return withZeroPrecision(column);
  if (isUnwrittenDecimalColumn(column)) return withDecimalColumnParams(column);
  return column;
}

type FillColumnParams = typeof withFilledColumnParams;

/** A view's column gets its enum's members and nothing else: a parameter the author left out is not stated, so `db verify` does not compare it. */
const withFilledViewColumnParams: FillColumnParams = (namespace, viewName, columnName, column) =>
  isEnumColumn(column) ? enumColumnWithMembers(namespace, viewName, columnName, column) : column;

function withFilledTypeParams(
  namespace: SqlNamespaceInput,
  name: string,
  tableOrView: unknown,
  fill: FillColumnParams,
): unknown {
  if (!isLoose(tableOrView)) return tableOrView;
  const columns = tableOrView['columns'];
  if (!isLoose(columns)) return tableOrView;
  const filled = Object.fromEntries(
    Object.entries(columns).map(([columnName, column]) => [
      columnName,
      fill(namespace, name, columnName, column),
    ]),
  );
  return { ...tableOrView, columns: filled };
}

/**
 * Writes the type parameters MySQL gives a column that the authored schema leaves out. Each MySQL enum column's members, from the value set the column names, go into its type parameters in the order the enum declares them, and a column whose own members differ from them is refused; the column's type is then `enum('A','B')`, so the database enforces the members and `db verify` sees a change to them as a change of the column's type. A `datetime`, `timestamp` or `time` column with no precision records precision 0, and a `decimal` column with no precision or scale the precision and scale the server gives it. A column of a view gets only its enum's members.
 */
export function fillTypeParams(input: SqlNamespaceInput): SqlNamespaceInput {
  const filledSlot = (entityKind: 'table' | 'view', fill: FillColumnParams) => {
    const slot = input.entries[entityKind];
    return slot === undefined
      ? {}
      : {
          [entityKind]: Object.fromEntries(
            Object.entries(slot).map(([name, entry]) => [
              name,
              withFilledTypeParams(input, name, entry, fill),
            ]),
          ),
        };
  };
  return {
    ...input,
    entries: {
      ...input.entries,
      ...filledSlot('table', withFilledColumnParams),
      ...filledSlot('view', withFilledViewColumnParams),
    },
  };
}

/** The refusal of views, which the MySQL and MariaDB targets neither introspect nor verify yet: `db sign` would sign a database without looking at the view. */
function rejectViews(input: SqlNamespaceInput): void {
  const [viewName] = Object.keys(input.entries['view'] ?? {});
  if (viewName === undefined) return;
  throw mysqlError(
    'CONTRACT.ARGUMENT_INVALID',
    `The MySQL and MariaDB targets do not support views yet: the contract declares view "${viewName}".`,
    { meta: { view: viewName } },
  );
}

/**
 * The MySQL target's refusal of expression and partial indexes, which it neither writes nor introspects yet.
 */
function rejectSqlBodyIndexes(input: SqlNamespaceInput): void {
  for (const [tableName, table] of Object.entries(input.entries['table'] ?? {})) {
    const indexes = isLoose(table) ? table['indexes'] : undefined;
    for (const index of Array.isArray(indexes) ? indexes : []) {
      if (!isLoose(index)) continue;
      if (index['expression'] !== undefined || index['where'] !== undefined) {
        throw mysqlError(
          'CONTRACT.ARGUMENT_INVALID',
          `The MySQL and MariaDB targets do not support expression or partial indexes yet: index "${String(index['name'] ?? '<unnamed>')}" on table "${tableName}" declares ${index['expression'] !== undefined ? 'an expression' : 'a where predicate'}. Use a fields-only index.`,
          { meta: { table: tableName } },
        );
      }
    }
  }
}

/**
 * The namespace factory the MySQL target hands `defineContract` and the PSL interpreter. MySQL has one namespace per connection, the framework's unbound slot.
 */
export function mysqlCreateNamespace(input: SqlNamespaceInput): MysqlDatabase {
  if (input.id !== UNBOUND_NAMESPACE_ID) {
    throw mysqlError(
      'CONTRACT.NAMESPACE_INVALID',
      `MySQL and MariaDB do not support namespaces, but the contract puts a model in namespace "${input.id}".`,
      { fix: 'Remove `namespace` from the model.', meta: { received: input.id } },
    );
  }
  rejectSqlBodyIndexes(input);
  rejectViews(input);
  return new MysqlDatabase(fillTypeParams(input));
}
