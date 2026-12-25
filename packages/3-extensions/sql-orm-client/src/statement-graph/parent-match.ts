import {
  type AnyExpression,
  DerivedTableSource,
  type SelectAst,
} from '@internal/sql-relational-core/ast';
import type { KeyList } from '../key-list';
import { combineWhereExprs } from '../where-utils';
import type { ColumnMapping, StorageRow } from './edge';
import { keyCondition } from './filter-data';
import { anyOf } from './filtered-statement';
import { type ChunkLimits, chunkKeys } from './key-chunks';
import { numberKeys } from './number-keys';
import { stitchKey } from './stitch-key';

/** How the statement of an include is limited to the parent rows that were read, whose keys a `FindRelated` gets. */
export interface ParentMatch {
  readonly keyColumns: readonly ColumnMapping[];
  statementsFor(ast: SelectAst, keys: readonly StorageRow[]): readonly SelectAst[];
}

export const RELATED_KEY_LIMITS: ChunkLimits = { parameters: 10_000, bytes: 1024 * 1024 };

/** SQLite takes at most 500 terms in a `UNION ALL`. */
const KEYS_IN_A_LIST = 400;

/** The statement joins the parent table, and is filtered by the parents' identity. */
export class IdentityMatch implements ParentMatch {
  readonly keyColumns: readonly ColumnMapping[];
  readonly limits: ChunkLimits;

  constructor(keyColumns: readonly ColumnMapping[], limits: ChunkLimits = RELATED_KEY_LIMITS) {
    this.keyColumns = Object.freeze([...keyColumns]);
    this.limits = limits;
    Object.freeze(this);
  }

  statementsFor(ast: SelectAst, keys: readonly StorageRow[]): readonly SelectAst[] {
    return chunkKeys(this.#uniqueKeys(keys), this.limits).map((chunk) =>
      withParentFilter(ast, anyOf(chunk.map((key) => keyCondition(this.keyColumns, key)))),
    );
  }

  #uniqueKeys(keys: readonly StorageRow[]): readonly StorageRow[] {
    const unique = new Map<string, StorageRow>();
    for (const key of keys) {
      const stitched = stitchKey(this.keyColumns.map(([source]) => key[source.alias]));
      if (!unique.has(stitched)) {
        unique.set(stitched, key);
      }
    }
    return [...unique.values()];
  }
}

/** The statement joins a list of the values the parent rows hold in the relation's columns, for a parent the database guarantees no identity of. */
export class ListMatch implements ParentMatch {
  readonly list: KeyList;
  readonly keyColumns: readonly ColumnMapping[];

  constructor(list: KeyList) {
    this.list = list;
    this.keyColumns = Object.freeze(
      list.columns
        .flatMap(({ decoded, raw }) => [decoded, raw])
        .map((column): ColumnMapping => [column, column]),
    );
    Object.freeze(this);
  }

  statementsFor(ast: SelectAst, rows: readonly StorageRow[]): readonly SelectAst[] {
    const { keys } = numberKeys(rows, this.list.columns);
    const statements: SelectAst[] = [];
    let sent = 0;
    for (const chunk of chunkKeys(
      keys.map(({ values }) =>
        Object.fromEntries(values.map(({ value }, index) => [index, value])),
      ),
      { ...RELATED_KEY_LIMITS, keys: KEYS_IN_A_LIST },
    )) {
      statements.push(this.list.fill(ast, keys.slice(sent, sent + chunk.length)));
      sent += chunk.length;
    }
    return statements;
  }
}

/** Adds the filter on the parents' identity beside the join to the parent table: in the innermost select, below every derived table that pages or removes duplicates. */
function withParentFilter(ast: SelectAst, filter: AnyExpression): SelectAst {
  const { from } = ast;
  if (from?.kind === 'derived-table-source') {
    return ast.withFrom(DerivedTableSource.as(from.alias, withParentFilter(from.query, filter)));
  }
  return ast.withWhere(
    combineWhereExprs([...(ast.where === undefined ? [] : [ast.where]), filter]),
  );
}
