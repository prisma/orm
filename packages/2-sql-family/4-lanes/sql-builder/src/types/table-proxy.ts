import type {
  ExtractAggregateTypes,
  ExtractCodecTypes,
  ExtractQueryOperationTypes,
  ExtractStorageColumnInputTypes,
  ExtractStorageColumnTypes,
  IsOptionalCreateColumn,
  StorageColumnMapAt,
  StorageTable,
} from '@internal/sql-contract/types';
import type { Functions, Subquery } from '@internal/sql-relational-core/functions';
import type { Expression, ExpressionBuilder, FieldProxy } from '../expression';
import type {
  DefaultScope,
  EmptyRow,
  JoinSource,
  QueryContext,
  RebindScope,
  Scope,
  ScopeField,
  StorageTableToScopeTable,
} from '../scope';
import type { NamespaceTable, TableNamesInNamespace, TableProxyContract } from './db';
import type { IndexReferences } from './index-reference';
import type {
  ColumnValues,
  DeleteQuery,
  InsertQuery,
  UpdateQuery,
  UpdateValues,
} from './mutation-query';
import type { ContractColumnRef } from './raw-query';
import type { WithJoin, WithSelect } from './shared';

// Homomorphic mapped form: result is always `Record<string, unknown>` even when
// `C` is generic, so it satisfies `QueryContext['resolvedColumnOutputTypes']`.
type ResolvedColumnTypes<
  C extends TableProxyContract,
  NsId extends string,
  TableName extends string,
  ColMap = StorageColumnMapAt<ExtractStorageColumnTypes<C>, NsId, TableName>,
  ColumnKeys extends string = [ColMap] extends [never] ? never : keyof ColMap & string,
> = {
  readonly [K in ColumnKeys]: ColMap extends Record<K, unknown> ? ColMap[K] : never;
};

type IsOptionalInsertColumn<
  C extends TableProxyContract,
  NsId extends string,
  Table extends StorageTable,
  TableName extends string,
  K,
> = IsOptionalCreateColumn<
  C,
  K extends keyof Table['columns'] ? Table['columns'][K] : never,
  NsId,
  TableName,
  K & string
>;

type InsertRow<
  C extends TableProxyContract,
  NsId extends string,
  Table extends StorageTable,
  TableName extends string,
  Values,
> = {
  [K in keyof Values as IsOptionalInsertColumn<C, NsId, Table, TableName, K> extends true
    ? never
    : K]: Values[K];
} & {
  [K in keyof Values as IsOptionalInsertColumn<C, NsId, Table, TableName, K> extends true
    ? K
    : never]?: Values[K];
} extends infer Row
  ? { [K in keyof Row]: Row[K] }
  : never;

type ResolvedInsertValues<
  C extends TableProxyContract,
  NsId extends string,
  Table extends StorageTable,
  TableName extends string,
  CT extends Record<string, { readonly input: unknown }>,
> =
  StorageColumnMapAt<ExtractStorageColumnInputTypes<C>, NsId, TableName> extends infer ColMap
    ? [ColMap] extends [never]
      ? InsertRow<C, NsId, Table, TableName, ColumnValues<Table, CT>>
      : InsertRow<C, NsId, Table, TableName, ColMap>
    : never;

// A non-null expression may supply a nullable column, but not the reverse.
// A scalar and a list with the same element codec are distinct SQL types.
type InsertField<T> = T extends ScopeField
  ? {
      codecId: T['codecId'];
      input?: T['input'];
      nullable: T['nullable'] extends false ? false : boolean;
    } & (T extends { many: true; elementNullable: infer E }
      ? { many: true; elementNullable: E extends false ? false : boolean }
      : { many?: false })
  : never;

type InsertProjection<Row, Target> = {
  [K in keyof Row]: K extends keyof Target ? InsertField<Target[K]> : never;
};

// SQL decides the number of rows. Only database defaults can run once per
// row, so execution-time generators do not make a column optional here.
type InsertSelectValues<Row, Columns, Values> = Omit<Values, keyof Row> & {
  [K in keyof Row]?: never;
} & {
  [K in Exclude<keyof Values & keyof Columns, keyof Row> as Columns[K] extends { nullable: false }
    ? Columns[K] extends { default: unknown }
      ? never
      : K
    : never]-?: Exclude<Values[K], undefined>;
};

type InsertSelectArgs<Values> =
  Record<never, never> extends Values ? [values?: Values] : [values: Values];

type ResolvedUpdateValues<
  C extends TableProxyContract,
  NsId extends string,
  Table extends StorageTable,
  TableName extends string,
  CT extends Record<string, { readonly input: unknown }>,
> =
  StorageColumnMapAt<ExtractStorageColumnInputTypes<C>, NsId, TableName> extends infer ColMap
    ? [ColMap] extends [never]
      ? UpdateValues<Table, CT>
      : { [K in keyof ColMap]?: ColMap[K] }
    : UpdateValues<Table, CT>;

type ResolvedUpdateExpressions<Table extends StorageTable> = {
  [K in keyof Table['columns']]?: Table['columns'][K] extends {
    readonly many: { readonly elementNullable: boolean };
  }
    ? Expression<{ codecId: Table['columns'][K]['codecId']; nullable: boolean; many: true }>
    : Expression<{ codecId: Table['columns'][K]['codecId']; nullable: boolean; many?: never }>;
};

/**
 * The table's columns as raw row specs read them: each carries its codec id,
 * its nullability, and the type the contract resolved it to, so naming one in
 * a spec inherits all three.
 */
export type ColumnRefs<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
  Columns = NamespaceTable<C, NsId, Name>['columns'],
  Resolved = ResolvedColumnTypes<C, NsId, Name>,
> = {
  readonly [K in keyof Columns & string]: ContractColumnRef<
    Columns[K] extends { readonly codecId: infer Id extends string } ? Id : string,
    Columns[K] extends { readonly nullable: infer N extends boolean } ? N : boolean,
    K extends keyof Resolved ? Resolved[K] : unknown
  >;
};

type ColumnInputTypes<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
> = StorageColumnMapAt<ExtractStorageColumnInputTypes<C>, NsId, Name>;

/** The table's columns as scope fields, with each column's resolved input type. */
export type TableScopeTable<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
> = StorageTableToScopeTable<NamespaceTable<C, NsId, Name>, ColumnInputTypes<C, NsId, Name>>;

/** The scope a table's callbacks see before any join. */
export type TableScope<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
> = DefaultScope<Name, NamespaceTable<C, NsId, Name>, ColumnInputTypes<C, NsId, Name>>;

export type ContractToQC<
  C extends TableProxyContract,
  NsId extends string = string,
  Name extends string = string,
> = {
  readonly codecTypes: ExtractCodecTypes<C>;
  readonly capabilities: C['requiredCapabilities'];
  readonly queryOperationTypes: ExtractQueryOperationTypes<C>;
  readonly resolvedColumnOutputTypes: ResolvedColumnTypes<C, NsId, Name>;
  readonly aggregateTypes: ExtractAggregateTypes<C>;
};

export type WhereFilter<
  C extends TableProxyContract,
  NsId extends keyof C['storage']['namespaces'] & string,
  Name extends TableNamesInNamespace<C, NsId>,
> = ExpressionBuilder<TableScope<C, NsId, Name>, ContractToQC<C, NsId, Name>>;

export interface TableProxy<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
  Alias extends string = Name,
  AvailableScope extends Scope = TableScope<C, NsId, Name>,
  QC extends QueryContext = ContractToQC<C, NsId, Name>,
> extends JoinSource<TableScopeTable<C, NsId, Name>, Alias>,
    WithSelect<QC, AvailableScope, EmptyRow>,
    WithJoin<QC, AvailableScope, C['requiredCapabilities']> {
  /** The table's columns, for naming in a raw statement's row spec. */
  readonly columns: ColumnRefs<C, NsId, Name>;

  /** The table's indexes, keyed by the name the contract source gave each, with their columns bound to this table's alias. */
  readonly indexes: IndexReferences<C, NsId, Name>;

  as<NewAlias extends string>(
    newAlias: NewAlias,
  ): TableProxy<C, NsId, Name, NewAlias, RebindScope<AvailableScope, Alias, NewAlias>, QC>;

  /** Insert one row per result. Projection aliases name destination columns.
   * Additional values are bound once and shared by all matching rows. */
  insert<Row extends Record<string, ScopeField>>(
    source: Subquery<Row> &
      (Row extends InsertProjection<Row, TableScopeTable<C, NsId, Name>> ? unknown : never),
    ...args: InsertSelectArgs<
      InsertSelectValues<
        NoInfer<Row>,
        NamespaceTable<C, NsId, Name>['columns'],
        ResolvedInsertValues<C, NsId, NamespaceTable<C, NsId, Name>, Name, QC['codecTypes']>
      >
    >
  ): InsertQuery<QC, AvailableScope, EmptyRow>;

  insert(
    rows: ReadonlyArray<
      ResolvedInsertValues<C, NsId, NamespaceTable<C, NsId, Name>, Name, QC['codecTypes']>
    >,
  ): InsertQuery<QC, AvailableScope, EmptyRow>;

  update(
    set: ResolvedUpdateValues<C, NsId, NamespaceTable<C, NsId, Name>, Name, QC['codecTypes']>,
  ): UpdateQuery<QC, AvailableScope, EmptyRow>;

  update(
    callback: (
      fields: FieldProxy<AvailableScope>,
      fns: Functions<QC>,
    ) => ResolvedUpdateExpressions<NamespaceTable<C, NsId, Name>>,
  ): UpdateQuery<QC, AvailableScope, EmptyRow>;

  delete(): DeleteQuery<QC, AvailableScope, EmptyRow>;
}
