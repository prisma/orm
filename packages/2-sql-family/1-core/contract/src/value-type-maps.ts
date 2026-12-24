import type {
  ParameterizedOutputTypesFunction,
  StoredValueType,
  ValueTypeSide,
} from '@internal/contract/types';

type Lookup<T, Key> = Key extends keyof T ? T[Key] : never;

type ColumnTypeParams<Column> = Column extends { readonly typeParams: infer TypeParams }
  ? TypeParams
  : undefined;

// The tables and views of a namespace, which never share a name.
type SourcesOf<Namespace> =
  Lookup<Namespace, 'entries'> extends infer Entries
    ? Entries extends { readonly view: infer Views }
      ? (Entries extends { readonly table: infer Tables } ? Tables : unknown) & Views
      : Lookup<Entries, 'table'>
    : never;

/**
 * `StorageColumnTypes` (`Side` `'output'`) or `StorageColumnInputTypes` (`'input'`) of a contract whose storage is `Storage`, by the rules of `FieldTypesFromDomain` (`@internal/contract/types`), with `Overrides` keyed by namespace, table or view, and column.
 */
export type ColumnTypesFromStorage<
  Storage,
  CodecTypes,
  ParameterizedOutputs extends ParameterizedOutputTypesFunction,
  Overrides,
  Side extends ValueTypeSide,
> = {
  readonly [Ns in keyof Lookup<Storage, 'namespaces'>]: {
    readonly [T in keyof SourcesOf<Lookup<Storage, 'namespaces'>[Ns]>]: {
      readonly [C in keyof Lookup<
        SourcesOf<Lookup<Storage, 'namespaces'>[Ns]>[T],
        'columns'
      >]: Lookup<SourcesOf<Lookup<Storage, 'namespaces'>[Ns]>[T], 'columns'>[C] extends infer Column
        ? StoredValueType<
            Column,
            Lookup<Column, 'codecId'>,
            ColumnTypeParams<Column>,
            Lookup<Lookup<Lookup<Overrides, Ns>, T>, C>,
            CodecTypes,
            ParameterizedOutputs,
            Side
          >
        : never;
    };
  };
};
