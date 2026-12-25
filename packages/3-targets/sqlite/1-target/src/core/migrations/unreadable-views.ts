import type { Contract } from '@internal/contract/types';
import {
  contractViewNamesByNamespace,
  type DeclaredView,
  declaredViewsBlockAdvice,
  type ViewTexts,
} from '@internal/family-sql/control';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { SqlQueryError } from '@internal/sql-errors';
import { blindCast } from '@internal/utils/casts';
import { quoteIdentifier } from '../sql-utils';
import { sqliteIdentifiersCollide } from './identifier-case';
import { declaredViewNamed } from './view-planning';

type Driver = Pick<SqlControlDriverInstance<string>, 'query'>;

/** A view the database has and can't read, with SQLite's reason, such as `no such table: main.order`. */
export interface UnreadableView {
  readonly name: string;
  readonly reason: string;
}

/** SQLite checks a view only when something reads it, so each is asked for its columns. */
export async function unreadableViews(driver: Driver): Promise<readonly UnreadableView[]> {
  const { rows } = await driver.query<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name",
  );
  const unreadable: UnreadableView[] = [];
  for (const { name } of rows) {
    try {
      await driver.query('SELECT name FROM pragma_table_info(?1)', [name]);
    } catch (error) {
      if (!SqlQueryError.is(error)) throw error;
      unreadable.push({ name, reason: error.message });
    }
  }
  return unreadable;
}

/**
 * The contracts a run brings the database to that declare a view, the last one first. A view can leave the contract in a later migration of the same run, so the contract of every migration counts. An edge holds its contract as JSON, which has the entries this reads.
 */
export function contractsWithViews({
  destinationContract,
  migrationEdges,
}: {
  readonly destinationContract: Contract<SqlStorage>;
  readonly migrationEdges: readonly { readonly destinationContractJson?: unknown }[];
}): readonly Contract<SqlStorage>[] {
  return [
    destinationContract,
    ...[...migrationEdges].reverse().map(({ destinationContractJson }) => destinationContractJson),
  ]
    .filter((contract) =>
      [...contractViewNamesByNamespace(contract).values()].some((names) => names.length > 0),
    )
    .map((contract) =>
      blindCast<
        Contract<SqlStorage>,
        'the destination contract, or the recorded contract of a migration, whose views were read'
      >(contract),
    );
}

/** The view that one of the contracts declares under a name, by the first that does. */
export function viewDeclaredByAny(
  contracts: readonly Contract<SqlStorage>[],
  name: string,
): DeclaredView | undefined {
  return contracts.map((contract) => declaredViewNamed(contract, name)).find(Boolean);
}

/** SQLite's errors for a change of a table that leaves a view unreadable, and for any such change while a view is. */
const ERROR_IN_VIEW = /^error in view (.+?)(?: after drop column)?: (.+)$/s;

/** The view an error of SQLite names, or `undefined` for an error about something else. */
export function viewInError(message: string): UnreadableView | undefined {
  const [, name, reason] = ERROR_IN_VIEW.exec(message) ?? [];
  return name === undefined || reason === undefined ? undefined : { name, reason };
}

export interface BlockingViewsFailure {
  readonly why: string;
  readonly meta:
    | { readonly dependentViews: readonly string[] }
    | { readonly blockingObjects: readonly { readonly kind: 'view'; readonly name: string }[] };
}

/** What a failure says about the views in its way. An `external` view that a contract of the run declares gets the way through the contract or a migration, and any other the ordinary advice, because the command goes on without it. */
export function blockingViewsFailure(input: {
  readonly names: readonly string[];
  readonly contracts: readonly Contract<SqlStorage>[];
  readonly migration: string | undefined;
  readonly offerMigration: boolean;
  readonly step: string;
  readonly texts: ViewTexts;
  readonly reason: string;
}): BlockingViewsFailure {
  const views = input.names.flatMap((name) => {
    const view = viewDeclaredByAny(input.contracts, name);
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
