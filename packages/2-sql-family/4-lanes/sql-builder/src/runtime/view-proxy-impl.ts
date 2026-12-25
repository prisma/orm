import type { StorageView } from '@internal/sql-contract/types';
import type { AnyFromSource, TableSource } from '@internal/sql-relational-core/ast';
import { structuredError } from '@internal/utils/structured-error';
import type { QueryContext, Scope } from '../scope';
import { type BuilderContext, emptyState, tableToScope } from './builder-base';
import { columnRefsOf } from './column-refs';
import { JoinedTablesImpl } from './joined-tables-impl';
import { tableSourceForProxy } from './table-source-for-proxy';

const NO_INDEXES: Readonly<Record<string, never>> = Object.freeze({});

/**
 * The run-time value of a view's `TableProxy`: what a table offers for reading, and methods that refuse to write.
 *
 * It takes no contract type, because `sql()` hands it out through a proxy that types it as `TableProxy`, and checking a generic class against that interface is costly.
 */
export class ViewProxyImpl extends JoinedTablesImpl<QueryContext, Scope> {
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

  get columns(): Readonly<Record<string, unknown>> {
    return columnRefsOf(this.#view.columns, this.#scope);
  }

  get indexes(): Readonly<Record<string, never>> {
    return NO_INDEXES;
  }

  getJoinOuterScope(): Scope {
    return this.#scope;
  }

  buildAst(): AnyFromSource {
    return this.#fromSource;
  }

  as(newAlias: string): ViewProxyImpl {
    return new ViewProxyImpl(this.#viewName, this.#view, newAlias, this.ctx, this.#namespaceId);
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
