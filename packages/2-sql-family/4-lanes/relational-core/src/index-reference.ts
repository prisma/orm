import { type IndexColumn, indexColumnName } from '@internal/sql-contract/index-naming';
import type { Index } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import type { Expression, ScopeField, StorageColumnScopeField } from './expression';

/**
 * An index of a table as a query reads it: its columns, bound to the table's alias, its type and its options. A query operation that searches what an index covers, such as Postgres's `fullTextMatches`, takes it in place of the columns and settings the index was built with.
 */
export interface IndexReference<
  Columns extends Readonly<Record<string, Expression<ScopeField>>> = Readonly<
    Record<string, Expression<ScopeField>>
  >,
  Type extends string | undefined = string | undefined,
  Options extends Readonly<Record<string, unknown>> | undefined =
    | Readonly<Record<string, unknown>>
    | undefined,
> {
  /** The index's columns by name, each the column of the aliased table; empty for an expression index. */
  readonly columns: Columns;
  readonly type: Type;
  readonly options: Options;
}

/** The name the contract source gave an index: the prefix of a wire name, or an exact (`map:`) name. */
type AuthoredIndexName<I> = I extends { readonly prefix: infer Prefix extends string }
  ? Prefix
  : I extends { readonly name: infer Name extends string }
    ? Name
    : never;

type IndexColumnNames<IndexColumns extends readonly IndexColumn[]> =
  IndexColumns[number] extends infer Column
    ? Column extends string
      ? Column
      : Column extends { readonly name: infer Name extends string }
        ? Name
        : never
    : never;

type IndexColumnExpressions<Columns, I> = I extends {
  readonly columns: infer IndexColumns extends readonly IndexColumn[];
}
  ? {
      readonly [Column in IndexColumnNames<IndexColumns>]: Column extends keyof Columns
        ? Columns[Column] extends { readonly codecId: string; readonly nullable: boolean }
          ? Expression<StorageColumnScopeField<Columns[Column]>>
          : never
        : never;
    }
  : Record<never, never>;

type IndexTypeOf<I> = I extends { readonly type: infer Type extends string } ? Type : undefined;

type IndexOptionsOf<I> = I extends {
  readonly options: infer Options extends Record<string, unknown>;
}
  ? Options
  : undefined;

/** The indexes of `I` whose authored name is `Key`. */
type IndexesNamed<I, Key> = I extends unknown
  ? AuthoredIndexName<I> extends Key
    ? I
    : never
  : never;

type IsUnion<T, Whole = T> = T extends unknown ? ([Whole] extends [T] ? false : true) : never;

/** The authored names of the indexes in `I` of type `Type`, leaving out a name another index in `I` shares. */
export type UniqueIndexNamesOfType<I, Type extends string> = {
  [Key in AuthoredIndexName<Extract<I, { readonly type: Type }>>]: true extends IsUnion<
    IndexesNamed<I, Key>
  >
    ? never
    : Key;
}[AuthoredIndexName<Extract<I, { readonly type: Type }>>];

/**
 * A storage table's indexes, keyed by the name the contract source gave each: the `name:` prefix, or the `map:` name. An unnamed index, such as a derived foreign-key backing index, appears under its default prefix. A name that more than one index shares is left out, as reading it is refused at runtime.
 */
export type TableIndexReferences<Table> = Table extends {
  readonly indexes: readonly (infer I)[];
  readonly columns: infer Columns;
}
  ? {
      readonly [Key in AuthoredIndexName<I> as true extends IsUnion<IndexesNamed<I, Key>>
        ? never
        : Key]: IndexReference<
        IndexColumnExpressions<Columns, IndexesNamed<I, Key>>,
        IndexTypeOf<IndexesNamed<I, Key>>,
        IndexOptionsOf<IndexesNamed<I, Key>>
      >;
    }
  : never;

export interface IndexReferencesInput {
  readonly namespaceId: string;
  readonly tableName: string;
  readonly table: {
    readonly indexes: ReadonlyArray<
      Pick<Index, 'name' | 'prefix' | 'columns' | 'type' | 'options'>
    >;
  };
  /** The column of the table as this query reads it: under the table's alias, with its codec. */
  readonly column: (columnName: string) => Expression<ScopeField>;
}

type NamedIndex = Pick<Index, 'name' | 'prefix' | 'type'>;

/** The name the contract source gave an index: the prefix of a wire name, or an exact (`map:`) name. */
function authoredIndexName(index: Pick<Index, 'name' | 'prefix'>): string {
  return index.prefix ?? index.name;
}

/** The authored names of the indexes of type `type`, leaving out a name another index shares. The run-time counterpart of `UniqueIndexNamesOfType`. */
export function uniqueIndexNamesOfType(
  indexes: ReadonlyArray<NamedIndex>,
  type: string,
): readonly string[] {
  const counts = new Map<string, number>();
  for (const index of indexes) {
    const name = authoredIndexName(index);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return indexes
    .filter((index) => index.type === type && counts.get(authoredIndexName(index)) === 1)
    .map(authoredIndexName);
}

/**
 * The index references of a table, keyed by authored name. A name more than one index shares throws `ORM.ARGUMENT_INVALID` when it is read.
 */
export function createIndexReferences(
  input: IndexReferencesInput,
): Readonly<Record<string, IndexReference>> {
  const byName = new Map<string, IndexReference[]>();
  for (const index of input.table.indexes) {
    const authoredName = authoredIndexName(index);
    const columns = Object.fromEntries(
      (index.columns ?? []).map(indexColumnName).map((column) => [column, input.column(column)]),
    );
    const reference = Object.freeze({
      columns: Object.freeze(columns),
      type: index.type,
      options: index.options,
    });
    byName.set(authoredName, [...(byName.get(authoredName) ?? []), reference]);
  }
  const references = {};
  for (const [authoredName, [reference, ...others]] of byName) {
    Object.defineProperty(references, authoredName, {
      enumerable: true,
      ...(others.length > 0
        ? { get: refuseAmbiguousName(input, authoredName) }
        : { value: reference }),
    });
  }
  return Object.freeze(references);
}

const ambiguousNameGetters = new WeakMap<IndexReferencesInput['table'], Map<string, () => never>>();

/** One getter per table and name, not per query; see `docs/reference/freeing-query-memory.md`. */
function refuseAmbiguousName(
  { namespaceId, tableName, table }: IndexReferencesInput,
  authoredName: string,
): () => never {
  let getters = ambiguousNameGetters.get(table);
  if (getters === undefined) {
    getters = new Map();
    ambiguousNameGetters.set(table, getters);
  }
  let getter = getters.get(authoredName);
  if (getter === undefined) {
    getter = () => {
      throw ambiguousIndexName({ namespaceId, tableName }, authoredName);
    };
    getters.set(authoredName, getter);
  }
  return getter;
}

function ambiguousIndexName(
  input: Pick<IndexReferencesInput, 'namespaceId' | 'tableName'>,
  authoredName: string,
) {
  return structuredError(
    'ORM.ARGUMENT_INVALID',
    `Table "${input.tableName}" has more than one index named "${authoredName}".`,
    {
      why: 'An index is read by the name its contract source gave it, and these indexes share that name.',
      nextActions: [
        {
          kind: 'user-choice',
          label: `Give each of these indexes of table "${input.tableName}" its own name in the contract source.`,
        },
      ],
      meta: { namespaceId: input.namespaceId, tableName: input.tableName, index: authoredName },
    },
  );
}
