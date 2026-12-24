import {
  type IndexColumn,
  type IndexOpclasses,
  indexColumnName,
} from '@internal/sql-schema-ir/naming';
import { SqlIndexIR } from '@internal/sql-schema-ir/types';
import type { IndexInput } from './ir/sql-index';

/** The schema node the planner builds for an index the contract states, which is what it compares. */
export function indexNodeOf(index: IndexInput): SqlIndexIR {
  return new SqlIndexIR({
    ...index,
    annotations: undefined,
    dependsOn: undefined,
    partial: index.where !== undefined,
  });
}

/** Whether the planner sees two indexes as the same index apart from their names. */
export function identicalIndexes(a: SqlIndexIR, b: SqlIndexIR): boolean {
  return a.contentEquals(b, {
    columnPresence: 'matching',
    bodies: 'verbatim',
    opclasses: 'matching',
  });
}

/** The index the contract build derives to back a foreign key on `columns`, as the planner sees it. */
export function derivedBackingIndexNode(columns: readonly string[]): SqlIndexIR {
  return plainIndexNode({ columns }, false);
}

/** Whether `index` is a plain non-unique index on exactly `columns` by name, in any ordering and with any operator classes: it serves the lookups of a foreign key on `columns` as the derived backing index does. */
export function plainIndexOnColumns(index: SqlIndexIR, columns: readonly string[]): boolean {
  return (
    !index.unique &&
    index.columns !== undefined &&
    isPlainIndexNode(index) &&
    sameColumns(index.columns.map(indexColumnName), columns)
  );
}

/** What already serves a plain index's lookups: the primary key, a unique constraint or a unique index on exactly its columns. */
export type ServingKey<TIndex, TUnique, TPrimaryKey> =
  | { readonly kind: 'primaryKey'; readonly primaryKey: TPrimaryKey }
  | { readonly kind: 'uniqueConstraint'; readonly unique: TUnique }
  | { readonly kind: 'index'; readonly index: TIndex };

type Keyed = { readonly columns: readonly string[] };

export interface KeyedTable<TIndex, TUnique extends Keyed, TPrimaryKey extends Keyed> {
  readonly indexes: readonly TIndex[];
  readonly nodeOf: (index: TIndex) => SqlIndexIR;
  readonly uniques: readonly TUnique[];
  readonly primaryKey: TPrimaryKey | undefined;
}

export function sameColumns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && startsWithColumns(a, b);
}

/** Whether `columns` begins with `leading`, in order: an index or key on such columns serves lookups on `leading`. */
export function startsWithColumns(columns: readonly string[], leading: readonly string[]): boolean {
  return (
    leading.length <= columns.length &&
    leading.every((column, position) => column === columns[position])
  );
}

/**
 * The key that serves every lookup of `index`, when `index` is a plain non-unique index in any ordering. The primary key and a unique constraint have no ordering, so they serve only an index without one. A unique index serves only when it has no predicate. With `uniqueIndexOrdering: 'compared'` it also has to order its columns as `index` does, which a declared index needs, since it can serve an ordered scan; a derived backing index serves only the lookups of its foreign key, which any ordering serves, so it passes `'ignored'`.
 */
export function servingKey<TIndex, TUnique extends Keyed, TPrimaryKey extends Keyed>(
  index: SqlIndexIR,
  table: KeyedTable<TIndex, TUnique, TPrimaryKey>,
  uniqueIndexOrdering: 'compared' | 'ignored',
): ServingKey<TIndex, TUnique, TPrimaryKey> | undefined {
  if (index.columns === undefined) return undefined;
  const columns = index.columns.map(indexColumnName);
  if (!plainIndexOnColumns(index, columns)) return undefined;
  if (identicalIndexes(index, derivedBackingIndexNode(columns))) {
    if (table.primaryKey !== undefined && sameColumns(table.primaryKey.columns, columns)) {
      return { kind: 'primaryKey', primaryKey: table.primaryKey };
    }
    const unique = table.uniques.find((constraint) => sameColumns(constraint.columns, columns));
    if (unique !== undefined) return { kind: 'uniqueConstraint', unique };
  }
  const uniqueIndex = table.indexes.find((candidate) => {
    const node = table.nodeOf(candidate);
    return (
      node.unique &&
      node.where === undefined &&
      node.columns !== undefined &&
      (uniqueIndexOrdering === 'ignored'
        ? sameColumns(node.columns.map(indexColumnName), columns)
        : identicalIndexes(
            plainIndexNode({ columns: node.columns, opclasses: node.opclasses }, false),
            index,
          ))
    );
  });
  return uniqueIndex === undefined ? undefined : { kind: 'index', index: uniqueIndex };
}

/**
 * Whether the contract build would drop the backing index it derives for a foreign key on `columns`, because the table already has an identical index or a key serving its lookups. `contract infer` asks this of a live table to decide whether a relation needs `index: false`.
 */
export function derivedBackingIndexIsRedundant<
  TIndex,
  TUnique extends Keyed,
  TPrimaryKey extends Keyed,
>(columns: readonly string[], table: KeyedTable<TIndex, TUnique, TPrimaryKey>): boolean {
  const derived = derivedBackingIndexNode(columns);
  return (
    table.indexes.some((index) => plainIndexOnColumns(table.nodeOf(index), columns)) ||
    servingKey(derived, table, 'ignored') !== undefined
  );
}

type NamedKey = Keyed & { readonly name?: string | undefined };

/** Whether the planner sees `index` as a plain index: its columns, their operator classes, uniqueness and nothing else. */
function isPlainIndexNode(index: SqlIndexIR): boolean {
  if (index.columns === undefined) return false;
  const { columns, opclasses } = index;
  return identicalIndexes(index, plainIndexNode({ columns, opclasses }, index.unique));
}

function plainIndexNode(
  elements: {
    readonly columns: readonly IndexColumn[];
    readonly opclasses?: IndexOpclasses | undefined;
  },
  unique: boolean,
): SqlIndexIR {
  return new SqlIndexIR({
    naming: { kind: 'exact', name: 'plain index' },
    ...elements,
    where: undefined,
    unique,
    type: undefined,
    options: undefined,
    annotations: undefined,
    dependsOn: undefined,
    partial: false,
  });
}

/**
 * The name of an object of the table that serves lookups on `columns` although the build would keep a derived backing index beside it: a named primary key or unique constraint, or a plain index, whose first columns are `columns`. A source that derives no backing index of its own names it on the relation instead of writing `index: false`.
 */
export function leadingBackingObjectName<
  TIndex,
  TUnique extends NamedKey,
  TPrimaryKey extends NamedKey,
>(
  columns: readonly string[],
  table: KeyedTable<TIndex, TUnique, TPrimaryKey> & { readonly nameOf: (index: TIndex) => string },
): string | undefined {
  const { primaryKey } = table;
  if (primaryKey?.name !== undefined && startsWithColumns(primaryKey.columns, columns)) {
    return primaryKey.name;
  }
  const unique = table.uniques.find(
    (constraint) => constraint.name !== undefined && startsWithColumns(constraint.columns, columns),
  );
  if (unique?.name !== undefined) return unique.name;
  const index = table.indexes.find((candidate) => {
    const node = table.nodeOf(candidate);
    return (
      node.columns !== undefined &&
      startsWithColumns(node.columns.map(indexColumnName), columns) &&
      isPlainIndexNode(node)
    );
  });
  return index === undefined ? undefined : table.nameOf(index);
}
