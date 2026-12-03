import type { HasCapabilities } from '@internal/sql-contract/capability-providers';
import type {
  AggregateTypesBase,
  QueryOperationTypesBase,
  StorageTable,
} from '@internal/sql-contract/types';
import type { AnyFromSource, CodecRef } from '@internal/sql-relational-core/ast';
import type {
  CodecTypesBase,
  ListScopeField,
  ScopeField,
  StorageColumnScopeField,
} from '@internal/sql-relational-core/expression';

export type { ScopeField };

export type TraitField = { traits: readonly string[]; nullable: boolean };
export type FieldSpec = ScopeField | TraitField;

/** `Method` when `Capabilities`, the contract's list of required capabilities, holds the key `Required`; `never` otherwise. */
export type GatedMethod<Capabilities, Required extends string, Method> =
  HasCapabilities<Capabilities, Required> extends true ? Method : never;

export declare const JoinOuterScope: unique symbol;

export type Expand<T> = { [K in keyof T]: T[K] } & unknown;
export type EmptyRow = Record<never, ScopeField>;

export type ScopeTable = Record<string, ScopeField>;

export type Scope = {
  topLevel: ScopeTable;
  namespaces: Record<string, ScopeTable>;
};

export type JoinSource<Row extends ScopeTable, Alias extends string> = {
  readonly [JoinOuterScope]: {
    topLevel: Row;
    namespaces: Record<Alias, Row>;
  };

  getJoinOuterScope(): Scope;
  buildAst(): AnyFromSource;
};

export type DefaultScope<Name extends string, Table extends StorageTable, ColumnInputs> = {
  topLevel: StorageTableToScopeTable<Table, ColumnInputs>;
  namespaces: {
    [K in Name]: StorageTableToScopeTable<Table, ColumnInputs>;
  };
};

/** The table's columns as scope fields, each carrying its resolved input type from `ColumnInputs` when the contract provides one. */
export type StorageTableToScopeTable<T extends StorageTable, ColumnInputs> = {
  [K in keyof T['columns']]: StorageColumnScopeField<
    T['columns'][K],
    [ColumnInputs] extends [never] ? never : K extends keyof ColumnInputs ? ColumnInputs[K] : never
  >;
};

type NamespaceColumnNames<S extends Scope> = {
  [Namespace in keyof S['namespaces']]: keyof S['namespaces'][Namespace];
}[keyof S['namespaces']];

/** A name stays top-level only while exactly one table in the merged scope has it. */
export type MergeScopes<A extends Scope, B extends Scope> = {
  topLevel: Expand<
    Omit<A['topLevel'], keyof B['topLevel'] | NamespaceColumnNames<B>> &
      Omit<B['topLevel'], keyof A['topLevel'] | NamespaceColumnNames<A>>
  >;
  namespaces: Expand<A['namespaces'] & B['namespaces']>;
};

export type RebindScope<S extends Scope, OldKey extends string, NewKey extends string> = {
  topLevel: S['topLevel'];
  namespaces: Expand<Omit<S['namespaces'], OldKey> & Record<NewKey, S['namespaces'][OldKey]>>;
};

/** A field read through an outer join: every key of `F`, with `nullable` true and `input` also allowing `null`. */
type NullableScopeField<F extends ScopeField> = {
  codecId: F['codecId'];
  nullable: true;
} & (F extends ListScopeField<string, boolean, infer E>
  ? Pick<ListScopeField<string, true, E>, 'many' | 'elementNullable'>
  : F extends { many: true }
    ? { many: true }
    : Record<never, never>) &
  ('codec' extends keyof F ? { codec?: CodecRef } : Record<never, never>) &
  ('input' extends keyof F
    ? { input?: Exclude<F['input'], undefined> | null }
    : Record<never, never>);

export type NullableScopeTable<S extends ScopeTable> = {
  [K in keyof S]: NullableScopeField<S[K]>;
};

export type NullableScope<S extends Scope> = {
  topLevel: NullableScopeTable<S['topLevel']>;
  namespaces: {
    [TableName in keyof S['namespaces']]: NullableScopeTable<S['namespaces'][TableName]>;
  };
};

export type QueryContext = {
  readonly codecTypes: CodecTypesBase;
  readonly capabilities: readonly string[];
  readonly queryOperationTypes: QueryOperationTypesBase;
  readonly resolvedColumnOutputTypes: Record<string, unknown>;
  /** The aggregate result map the contract emits, settled per operation and input codec. */
  readonly aggregateTypes: AggregateTypesBase;
};

export type { StorageTable };
