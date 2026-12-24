import type { DeclaredView } from './declared-view';
import { listed } from './schema-contents';

/** The SQL that drops a view, as advice writes it: Prisma doesn't record whether a view is materialized. */
export function dropViewText(sqlName: string): string {
  return `\`DROP VIEW ${sqlName}\`, or DROP MATERIALIZED VIEW for a materialized one`;
}

const FILL_AND_APPLY =
  'Write the SQL that creates the view into that step, run the file with `node`, and apply the migration with `prisma db migrate`.';

/** How to build an empty database, where no view can exist before the tables it reads. */
export const EMPTY_DATABASE_ADVICE = `Prisma never creates a view, and a view can't exist before the tables it reads, so build an empty database with migrations. Run \`prisma migration plan\`, with \`--from @empty\` if the project has no migrations yet: a migration it writes has a step for each view in its migration.ts. ${FILL_AND_APPLY} If the migrations on disk already lead to this contract, run only \`prisma db migrate\`.`;

/** The way that works for every database `db init` or `db update` changes: the tables without the view, then the view, then both. */
function withoutViewsFirst(views: readonly DeclaredView[], dropThem: boolean): string {
  const [it, them] = views.length === 1 ? ['the view', 'it'] : ['the views', 'them'];
  const drop = dropThem
    ? `, drop ${them} from the database with ${listed(views.map(({ sqlName }) => dropViewText(sqlName)))}`
    : `, drop ${them} from the database if ${views.length === 1 ? 'it exists and reads' : 'they exist and read'} what this run changes`;
  return `take ${it} out of the contract source, run \`prisma contract emit\`${drop}, and run this command; then create or replace ${it} in the database with your own SQL, put ${them} back into the contract source, run \`prisma contract emit\`, and run this command again.`;
}

/** The two ways to change tables and views together. */
function tablesAndViewsAdvice(input: {
  readonly inMigration: string;
  readonly without: string;
  /** A migration can start only from a contract the project has recorded, so none is offered for a database whose contract isn't known. */
  readonly offerMigration: boolean;
}): string {
  const { inMigration, without } = input;
  return input.offerMigration
    ? `If \`prisma db migrate\` keeps this database up to date, or the project has no migrations yet and its \`db\` ref is at this database's contract, plan a migration with \`prisma migration plan\`: ${inMigration} Otherwise ${without}`
    : `${without.charAt(0).toUpperCase()}${without.slice(1)}`;
}

/** How to go on when a view is missing or differs and the run would also change other things. `migrationHasSteps` says whether a planned migration would have a step for each view. */
export function pendingChangesAdvice(
  views: readonly DeclaredView[],
  migrationHasSteps: boolean,
): string {
  return `Prisma never creates or changes a view, and this run would also change other things, which a view may read. ${tablesAndViewsAdvice(
    {
      inMigration: `it writes a step for each view into migration.ts. ${FILL_AND_APPLY}`,
      without: withoutViewsFirst(views, false),
      offerMigration: migrationHasSteps,
    },
  )}`;
}

/** How to go on when a view the contract declares reads what an operation changes, so that PostgreSQL refuses the operation. Dropping the view by hand and running the command again would not help: `db update` refuses while a declared view is missing. */
export function declaredViewsBlockAdvice(input: {
  readonly views: readonly DeclaredView[];
  /** The other objects in the way, such as `function f()`. */
  readonly others: readonly string[];
  /** The directory of the migration that failed, when one did. */
  readonly migration: string | undefined;
  readonly databaseContractKnown: boolean;
}): string {
  const { views } = input;
  const them = views.length === 1 ? 'it' : 'them';
  const others =
    input.others.length === 0
      ? ''
      : ` Also drop or change ${listed(input.others)} in the database yourself.`;
  const drops = listed(views.map(({ sqlName }) => dropViewText(sqlName)));
  const steps = `add a \`rawSql\` step that drops ${them} before the change, with ${drops}, and one that creates ${them} again after the change.`;
  const advice =
    input.migration === undefined
      ? tablesAndViewsAdvice({
          inMigration: `in its migration.ts, ${steps} Run the file with \`node\`, and apply the migration with \`prisma db migrate\`.`,
          without: withoutViewsFirst(views, true),
          offerMigration: input.databaseContractKnown,
        })
      : `If no other database has applied migration "${input.migration}", change its migration.ts: ${steps} Then run the file with \`node\`, and run \`prisma db migrate\` again.`;
  return `The contract declares ${listed(views.map(({ sqlName }) => `view ${sqlName}`))}, and PostgreSQL keeps what a view reads from changing. Prisma never drops a view. ${advice}${others}`;
}

/** How to go on when only views differ. */
export const ONLY_VIEWS_DIFFER_ADVICE =
  'Prisma never creates or changes a view. Create or change each view with your own SQL so that it matches the contract, or correct its declaration in the contract source and run `prisma contract emit`; then run this command again.';

export function viewStepComment(input: {
  readonly sqlName: string;
  readonly change:
    | { readonly kind: 'new' }
    | { readonly kind: 'replacesTable'; readonly tableDropped: boolean }
    | { readonly kind: 'changed'; readonly differences: readonly string[] };
}): string {
  const { sqlName, change } = input;
  const run = 'Then run this file with `node`.';
  const create = (statement: string) => [`  ${statement} ${sqlName} AS`, '  SELECT ...;'];
  switch (change.kind) {
    case 'new':
      return [
        `View ${sqlName} is new to the contract. Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL.`,
        'This also works on a database that has the view already:',
        ...create('CREATE OR REPLACE VIEW'),
        'or, for a materialized view:',
        ...create('CREATE MATERIALIZED VIEW IF NOT EXISTS'),
        'Delete this step only if something else creates the view before this migration runs, in a new and empty database too.',
        run,
      ].join('\n');
    case 'replacesTable':
      return [
        change.tableDropped
          ? `View ${sqlName} takes the place of the table of that name, which an earlier step of this migration drops.`
          : `View ${sqlName} takes the place of the table of that name. This migration doesn't drop that table, because its control policy doesn't let Prisma change it: drop or rename it before this step.`,
        "Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL:",
        ...create('CREATE VIEW'),
        'or, for a materialized view:',
        ...create('CREATE MATERIALIZED VIEW'),
        "Don't delete this step: without the view, the migration fails.",
        run,
      ].join('\n');
    case 'changed':
      return [
        `The declaration of view ${sqlName} changed: ${change.differences.join('; ')}.`,
        'If the view in the database was right all along and only the declaration is corrected, delete this step.',
        "Otherwise replace placeholder(...) with a string that holds your SQL, because Prisma doesn't change views:",
        `  DROP VIEW ${sqlName};`,
        ...create('CREATE VIEW'),
        'or, for a materialized view:',
        `  DROP MATERIALIZED VIEW ${sqlName};`,
        ...create('CREATE MATERIALIZED VIEW'),
        'Dropping a view also drops its grants, and the indexes of a materialized view. Add the SQL that creates them again.',
        'If this migration drops or changes a column that the view reads, PostgreSQL refuses while the view exists. Then drop the view in a `rawSql` step of its own before that change, and only create it here.',
        run,
      ].join('\n');
  }
}
