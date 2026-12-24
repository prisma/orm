import type {
  DefaultScope,
  EmptyRow,
  JoinSource,
  QueryContext,
  RebindScope,
  Scope,
  StorageTableToScopeTable,
} from '../scope';
import type { NamespaceView, TableProxyContract } from './db';
import type { WithJoin, WithSelect } from './shared';
import type { ColumnInputTypes, ColumnRefs, ContractToQC } from './table-proxy';

type ViewScope<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
> = DefaultScope<Name, NamespaceView<C, NsId, Name>, ColumnInputTypes<C, NsId, Name>>;

/** The view's columns as scope fields, with each column's resolved input type. */
export type ViewScopeTable<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
> = StorageTableToScopeTable<NamespaceView<C, NsId, Name>, ColumnInputTypes<C, NsId, Name>>;

/** A database view: what a table offers for reading. It has no indexes, and nothing writes to it. */
export interface ViewProxy<
  C extends TableProxyContract,
  NsId extends string,
  Name extends string,
  Alias extends string = Name,
  AvailableScope extends Scope = ViewScope<C, NsId, Name>,
  QC extends QueryContext = ContractToQC<C, NsId, Name>,
> extends JoinSource<ViewScopeTable<C, NsId, Name>, Alias>,
    WithSelect<QC, AvailableScope, EmptyRow>,
    WithJoin<QC, AvailableScope, C['requiredCapabilities']> {
  /** The view's columns, for naming in a raw statement's row spec. */
  readonly columns: ColumnRefs<C, NsId, Name, NamespaceView<C, NsId, Name>['columns']>;

  as<NewAlias extends string>(
    newAlias: NewAlias,
  ): ViewProxy<C, NsId, Name, NewAlias, RebindScope<AvailableScope, Alias, NewAlias>, QC>;
}
