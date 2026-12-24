import type { StorageView } from '@internal/sql-contract/types';
import type { AnyFromSource, TableSource } from '@internal/sql-relational-core/ast';
import { blindCast } from '@internal/utils/casts';
import { structuredError } from '@internal/utils/structured-error';
import type { JoinOuterScope, JoinSource, QueryContext, RebindScope, Scope } from '../scope';
import type { TableProxyContract } from '../types/db';
import type { ViewProxy, ViewScopeTable } from '../types/view-proxy';
import { type BuilderContext, emptyState, tableToScope } from './builder-base';
import { columnRefsOf } from './column-refs';
import { JoinedTablesImpl } from './joined-tables-impl';
import { tableSourceForProxy } from './table-source-for-proxy';

/** A view of the contract: what a table offers for reading. The methods that write exist only to say why they refuse, because the types offer none. */
export class ViewProxyImpl<
    C extends TableProxyContract,
    Name extends string,
    Alias extends string,
    AvailableScope extends Scope,
    QC extends QueryContext & { readonly capabilities: C['requiredCapabilities'] },
    NsId extends string = string,
  >
  extends JoinedTablesImpl<QC, AvailableScope>
  implements ViewProxy<C, NsId, Name, Alias, AvailableScope, QC>
{
  declare readonly [JoinOuterScope]: JoinSource<
    ViewScopeTable<C, NsId, Name>,
    Alias
  >[typeof JoinOuterScope];

  readonly #viewName: string;
  readonly #view: StorageView;
  readonly #namespaceId: string;
  readonly #fromSource: TableSource;
  readonly #scope: Scope;

  constructor(
    viewName: string,
    view: StorageView,
    alias: string,
    ctx: BuilderContext,
    namespaceId: string,
  ) {
    const fromSource = tableSourceForProxy(viewName, alias, namespaceId);
    const scope = tableToScope(alias, view, {
      storage: ctx.storage,
      tableName: viewName,
      namespaceId,
    });
    super(emptyState(fromSource, scope), ctx);
    this.#viewName = viewName;
    this.#view = view;
    this.#namespaceId = namespaceId;
    this.#fromSource = fromSource;
    this.#scope = scope;
  }

  get columns(): ViewProxy<C, NsId, Name, Alias, AvailableScope, QC>['columns'] {
    return blindCast<
      ViewProxy<C, NsId, Name, Alias, AvailableScope, QC>['columns'],
      "the view states each column's codec and nullability at runtime; the declared type is the contract's own statement about the same columns, which a runtime value cannot carry"
    >(columnRefsOf(this.#view.columns, this.#scope));
  }

  getJoinOuterScope(): Scope {
    return this.#scope;
  }

  buildAst(): AnyFromSource {
    return this.#fromSource;
  }

  as<NewAlias extends string>(
    newAlias: NewAlias,
  ): ViewProxy<C, NsId, Name, NewAlias, RebindScope<AvailableScope, Alias, NewAlias>, QC> {
    return new ViewProxyImpl<
      C,
      Name,
      NewAlias,
      RebindScope<AvailableScope, Alias, NewAlias>,
      QC,
      NsId
    >(this.#viewName, this.#view, newAlias, this.ctx, this.#namespaceId);
  }

  insert(): never {
    return this.#refuseWrite('insert');
  }

  update(): never {
    return this.#refuseWrite('update');
  }

  delete(): never {
    return this.#refuseWrite('delete');
  }

  #refuseWrite(method: string): never {
    throw structuredError(
      'ORM.OPERATION_UNSUPPORTED',
      `${method}() cannot write to "${this.#viewName}": it is a view`,
      {
        why: 'Prisma reads a view and never writes to it.',
        fix: 'Write to the tables the view reads.',
        meta: {
          method,
          namespaceId: this.#namespaceId,
          view: this.#viewName,
          reason: 'view',
        },
      },
    );
  }
}
