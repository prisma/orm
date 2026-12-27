import type {
  AsyncIterableResult,
  RuntimeExecuteOptions,
} from '@internal/framework-components/runtime';
import { blindCast } from '@internal/utils/casts';
import type { RuntimeScope, SqlOrmPlan } from './runtime-scope';

/** The names that the reader of a query wants its columns under, by alias. A column that has none is left out of the rows. */
export type ColumnNames = Readonly<Record<string, string>>;

/** The options of a query with names for its columns, which the runtime passes on to where the rows are decoded. The published type of the options does not show them. */
interface NamedQueryOptions extends RuntimeExecuteOptions {
  readonly columnNames: ColumnNames;
}

function hasColumnNames(options: RuntimeExecuteOptions): options is NamedQueryOptions {
  return 'columnNames' in options;
}

/** The names that {@link queryNamed} sent with a query, for the runtime that decodes its rows. */
export function columnNamesOf(options: RuntimeExecuteOptions | undefined): ColumnNames | undefined {
  return options !== undefined && hasColumnNames(options) ? options.columnNames : undefined;
}

/** The member of an activity handle that holds the `query` the runtime gave it, which tells {@link queryNamed} whether something replaced it. No object and no function is made for it, because anything more that each call makes and links to its handle can keep the whole call in long-lived memory. */
export const ownQuery = Symbol('ownQuery');

export interface OwnQueryTarget {
  readonly [ownQuery]: RuntimeScope['query'];
}

/** Whether `target` is a handle that the runtime made and whose `query` nothing wraps. */
export function hasOwnQuery(target: RuntimeScope): target is RuntimeScope & OwnQueryTarget {
  return ownQuery in target && target[ownQuery] === target.query;
}

/**
 * The rows of `plan` as `target.query(plan)` gives them, with each column under the name that `names` has for its alias, and without the columns that it has none for. `undefined`, and nothing is sent, when code that is not the runtime's stands between: `target` is not a handle that the runtime made, something wraps its `query`, or its statements take a route of a subclass. Such code expects rows by column, may keep them, and may drop an option that it doesn't know.
 */
export function queryNamed(
  target: RuntimeScope,
  plan: SqlOrmPlan<unknown>,
  names: ColumnNames,
): AsyncIterableResult<Record<string, unknown>> | undefined {
  if (!hasOwnQuery(target)) return undefined;
  const options: NamedQueryOptions = { columnNames: names };
  return target.query<Record<string, unknown>>(
    blindCast<
      SqlOrmPlan<Record<string, unknown>>,
      'the row type of the plan names the columns, and these rows have other names'
    >(plan),
    options,
  );
}
