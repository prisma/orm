import type { Contract } from '@internal/contract/types';
import {
  contractViewNamesByNamespace,
  declaredViewsBlockAdvice,
  type ViewTexts,
} from '@internal/family-sql/control';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { SqlQueryError } from '@internal/sql-errors';
import { quoteIdentifier } from '../sql-utils';
import { sqliteIdentifiersCollide } from './identifier-case';
import { declaredViewNamed } from './view-planning';

type Driver = Pick<SqlControlDriverInstance<string>, 'query'>;

/** A view the database has and can't read, with SQLite's reason, such as `no such table: main.order`. */
export interface UnreadableView {
  readonly name: string;
  readonly reason: string;
}

/** The views of a database by name, each with the reason why it can't be read, or `undefined` for one that can. SQLite checks a view only when something reads it, so each is asked for its columns. */
export async function viewsWithReasons(
  driver: Driver,
): Promise<ReadonlyMap<string, string | undefined>> {
  const { rows } = await driver.query<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name",
  );
  const views = new Map<string, string | undefined>();
  for (const { name } of rows) {
    try {
      await driver.query('SELECT name FROM pragma_table_info(?1)', [name]);
      views.set(name, undefined);
    } catch (error) {
      if (!SqlQueryError.is(error)) throw error;
      views.set(name, error.message);
    }
  }
  return views;
}

export function unreadableOf(
  views: ReadonlyMap<string, string | undefined>,
): readonly UnreadableView[] {
  return [...views].flatMap(([name, reason]) => (reason === undefined ? [] : [{ name, reason }]));
}

/** Whether a contract declares a view. Without one, a run asks the database nothing about views. */
export function declaresViews(contract: Contract<SqlStorage>): boolean {
  return [...contractViewNamesByNamespace(contract).values()].some((names) => names.length > 0);
}

/** The view that an error of SQLite names, as in `error in view totals: no such table: main.order` and `error in view totals after drop column: no such column: price`, or `undefined` for an error about something else. A name can hold any text, so it is looked for among `names`, the longest first. */
export function viewInError(message: string, names: Iterable<string>): UnreadableView | undefined {
  for (const name of [...names].sort((left, right) => right.length - left.length)) {
    for (const start of [`error in view ${name}: `, `error in view ${name} after drop column: `]) {
      if (message.startsWith(start)) return { name, reason: message.slice(start.length) };
    }
  }
  return undefined;
}

export interface BlockingViewsFailure {
  readonly why: string;
  readonly meta:
    | { readonly dependentViews: readonly string[] }
    | { readonly blockingObjects: readonly { readonly kind: 'view'; readonly name: string }[] };
}

/** What a failure says about the views in its way. An `external` view that the contract declares gets the way through the contract or a migration, and any other the ordinary advice, because the command goes on without it. */
export function blockingViewsFailure(input: {
  readonly names: readonly string[];
  readonly contract: Contract<SqlStorage>;
  readonly migration: string | undefined;
  readonly offerMigration: boolean;
  readonly step: string;
  readonly texts: ViewTexts;
  readonly reason: string;
}): BlockingViewsFailure {
  const views = input.names.flatMap((name) => {
    const view = declaredViewNamed(input.contract, name);
    return view?.control === 'external' ? [view] : [];
  });
  const others = input.names.filter(
    (name) => !views.some((view) => sqliteIdentifiersCollide(view.name, name)),
  );
  if (views.length === 0) {
    return {
      why: input.reason,
      meta: {
        blockingObjects: others.map((name) => ({ kind: 'view', name: quoteIdentifier(name) })),
      },
    };
  }
  return {
    why: declaredViewsBlockAdvice({
      views,
      others:
        others.length === 0
          ? undefined
          : `${others.length === 1 ? 'view' : 'views'} ${listed(others.map(quoteIdentifier))}`,
      migration: input.migration,
      offerMigration: input.offerMigration,
      step: input.step,
      texts: input.texts,
    }),
    meta: { dependentViews: views.map(({ sqlName }) => sqlName) },
  };
}

export function listed(items: readonly string[]): string {
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
