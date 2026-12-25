import type { Contract } from '@internal/contract/types';
import {
  contractViewNamesByNamespace,
  declaredViewsBlockAdvice,
} from '@internal/family-sql/control';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { SqlQueryError } from '@internal/sql-errors';
import { quoteIdentifier } from '../sql-utils';
import { SQLITE_VIEW_TEXTS, STATEMENTS_IN_ENTRIES } from './view-advice';
import { declaredViewNamed } from './view-planning';

type Driver = Pick<SqlControlDriverInstance<string>, 'query'>;

/** A view the database has and can't read, with SQLite's reason, such as `no such table: main.order`. */
export interface UnreadableView {
  readonly name: string;
  readonly reason: string;
}

/** The views of a database by name, each with the reason why it can't be read, or `undefined` for one that can. */
export type DatabaseViews = ReadonlyMap<string, string | undefined>;

/** SQLite checks a view only when something reads it, so each is asked for its columns. */
export async function viewsWithReasons(driver: Driver): Promise<DatabaseViews> {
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

export function unreadableOf(views: DatabaseViews): readonly UnreadableView[] {
  return [...views].flatMap(([name, reason]) => (reason === undefined ? [] : [{ name, reason }]));
}

/** Whether a run has to know the database's views: the contract it goes to declares one, or its own operations create one. Any other run asks the database nothing about views. */
export function concernsViews(
  contract: Contract<SqlStorage>,
  operations: readonly { readonly execute: readonly { readonly sql: string }[] }[],
): boolean {
  return (
    [...contractViewNamesByNamespace(contract).values()].some((names) => names.length > 0) ||
    operations.some(({ execute }) =>
      execute.some(({ sql }) => /\bcreate\s+(?:temp(?:orary)?\s+)?view\b/i.test(sql)),
    )
  );
}

/** The view that an error of SQLite names, as in `error in view totals: no such table: main.order` and `error in view totals after rename: ambiguous column name: price`, or `undefined` for an error about something else. A name can hold any text, so it is looked for among `names`, the longest first. */
export function viewInError(message: string, names: Iterable<string>): UnreadableView | undefined {
  for (const name of [...names].sort((left, right) => right.length - left.length)) {
    const start = `error in view ${name}`;
    const reason = message.startsWith(start)
      ? /^(?: after [a-z ]+)?: (.*)$/s.exec(message.slice(start.length))?.[1]
      : undefined;
    if (reason !== undefined) return { name, reason };
  }
  return undefined;
}

export interface ViewsFailure {
  readonly why: string;
  readonly meta:
    | { readonly dependentViews: readonly string[] }
    | { readonly blockingObjects: readonly { readonly kind: 'view'; readonly name: string }[] };
}

/** What a failure says about the views in its way, or that it leaves unreadable. A view that the contract declares `external`, or that the run itself created, gets the way through the contract or a migration: the database lacks it after the rollback, or the command needs it. Any other gets the ordinary advice, to drop or change it by hand, because the command goes on without it. */
export function viewsFailure(input: {
  readonly names: readonly string[];
  /** The contract the command needs the views of. */
  readonly contract: Contract<SqlStorage> | undefined;
  /** The views the database had before the run. */
  readonly viewsBefore: DatabaseViews;
  readonly migration: string | undefined;
  readonly offerMigration: boolean;
  readonly step: string;
  readonly whenAViewReadsAChange: string;
  readonly reason: string;
}): ViewsFailure {
  const views = input.names.filter(
    (name) =>
      !input.viewsBefore.has(name) ||
      declaredViewNamed(input.contract ?? null, name)?.control === 'external',
  );
  const others = input.names.filter((name) => !views.includes(name));
  if (views.length === 0) {
    return {
      why: input.reason,
      meta: {
        blockingObjects: others.map((name) => ({ kind: 'view', name: quoteIdentifier(name) })),
      },
    };
  }
  const sqlNames = views.map(quoteIdentifier);
  const advice = declaredViewsBlockAdvice({
    views: sqlNames.map((sqlName) => ({ sqlName })),
    others:
      others.length === 0
        ? undefined
        : `${others.length === 1 ? 'view' : 'views'} ${listed(others.map(quoteIdentifier))}`,
    migration: input.migration,
    offerMigration: input.offerMigration,
    step: input.step,
    whenAViewReadsAChange: input.whenAViewReadsAChange,
    texts: SQLITE_VIEW_TEXTS,
  });
  return {
    why: input.migration === undefined ? advice : `${advice} ${STATEMENTS_IN_ENTRIES}`,
    meta: { dependentViews: sqlNames },
  };
}

export function listed(items: readonly string[]): string {
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
