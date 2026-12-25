import type { DeclaredView } from './declared-view';
import { listed } from './schema-contents';

type Named = Pick<DeclaredView, 'sqlName'>;

/** The SQL that drops views, as advice writes it: Prisma doesn't record whether a view is materialized. One statement drops views that read each other, in any order. */
export function dropViewsText(views: readonly Named[]): string {
  return `\`DROP VIEW ${views.map(({ sqlName }) => sqlName).join(', ')}\` (write DROP MATERIALIZED VIEW for a materialized one, and name every other view that reads what you drop)`;
}

const FILL_AND_APPLY =
  'write the SQL that creates the view into that step, run the file with `node`, and apply the migration with `prisma db migrate`.';

const WHAT_A_VIEW_NEEDS =
  'Before the view, create what it needs and the database lacks: its schema, and the enum types it returns.';

/** How to build an empty database, where no view can exist before the tables it reads. */
export const EMPTY_DATABASE_ADVICE = `Prisma never creates a view, and a view can't exist before the tables it reads, so build an empty database with migrations. Run \`prisma migration plan\`, with \`--from @empty\` if the project has no migrations yet: a migration it writes has a step for each view in its migration.ts. Then ${FILL_AND_APPLY} If the migrations on disk already lead to this contract, run only \`prisma db migrate\`.`;

/** The way that works for every database `db init` or `db update` changes: everything but the view, then the view, then both. */
function withoutViewsFirst(views: readonly DeclaredView[], onlyIfInTheWay: boolean): string {
  const [it, them] = views.length === 1 ? ['the view', 'it'] : ['the views', 'them'];
  const condition = onlyIfInTheWay
    ? `, if the database has ${them} and what this run changes is read by ${them}`
    : '';
  return `take ${it} out of the contract source, run \`prisma contract emit\`, drop ${them} with ${dropViewsText(views)}${condition}, and run this command. Then create or replace ${it} with your own SQL, put ${them} back into the contract source, run \`prisma contract emit\`, and run this command again. ${WHAT_A_VIEW_NEEDS}`;
}

/** The two ways to change tables and views together, by what the user changes the database with. A migration can start only from a contract the project has recorded, so without `inMigration` only the other way is given. */
function tablesAndViewsAdvice(inMigration: string | undefined, without: string): string {
  return inMigration === undefined
    ? `${without.charAt(0).toUpperCase()}${without.slice(1)}`
    : `If you change this database with \`prisma db migrate\`: ${inMigration} If you change it with \`prisma db update\`: ${without}`;
}

/** How to go on when a view is missing or differs and the run would also change other things. `migrationHasSteps` says whether a planned migration would have a step for each view. */
export function pendingChangesAdvice(
  views: readonly DeclaredView[],
  migrationHasSteps: boolean,
): string {
  return `Prisma never creates or changes a view, and this run would also change other things, which a view may read. ${tablesAndViewsAdvice(
    migrationHasSteps
      ? `run \`prisma migration plan\`, unless a migration on disk already leads to this contract. That migration has a step for each view in its migration.ts: ${FILL_AND_APPLY}`
      : undefined,
    withoutViewsFirst(views, true),
  )}`;
}

/** How to go on when a view that Prisma's contract declares reads what an operation changes, so that PostgreSQL refuses the operation. Dropping the view by hand and running the command again would not help: `db update` refuses while a declared view is missing, and `db migrate` rolls back. */
export function declaredViewsBlockAdvice(input: {
  readonly views: readonly DeclaredView[];
  /** The other objects in the way, such as `function f()`. */
  readonly others: readonly string[];
  /** The directory of the migration that failed, when one did. */
  readonly migration: string | undefined;
  /** Whether `migration plan` would write a migration for the change: not when the database is signed with the contract the run goes to, and has only drifted from it. */
  readonly offerMigration: boolean;
}): string {
  const { views } = input;
  const them = views.length === 1 ? 'it' : 'them';
  const others =
    input.others.length === 0
      ? ''
      : ` Also drop or change ${listed(input.others)} in the database yourself.`;
  const steps = `add a \`rawSql\` step before the one that fails, which drops ${them} with ${dropViewsText(views)}. After the one that fails, create again each dropped view that the contract still declares, and a view after the views it reads.`;
  const advice =
    input.migration === undefined
      ? tablesAndViewsAdvice(
          input.offerMigration
            ? `run \`prisma migration plan\`, unless a migration on disk already makes this change. In that migration's migration.ts, add a \`rawSql\` step before the change, which drops ${them} with ${dropViewsText(views)}, and one after the change that creates ${them} again; run the file with \`node\`, and apply the migration with \`prisma db migrate\`.`
            : undefined,
          withoutViewsFirst(views, false),
        )
      : `If no other database has applied migration "${input.migration}", change its migration.ts: ${steps} Then run the file with \`node\`, and run \`prisma db migrate\` again.`;
  return `PostgreSQL keeps what a view reads from changing, and Prisma never drops a view. ${advice}${others}`;
}

/** How to go on when only views differ. */
export const ONLY_VIEWS_DIFFER_ADVICE = `Prisma never creates or changes a view. Create or change each view with your own SQL so that it matches the contract, or correct its declaration in the contract source and run \`prisma contract emit\`; then run this command again. ${WHAT_A_VIEW_NEEDS}`;

/** Why a view's step is in the migration. */
export type ViewStepReason =
  | { readonly kind: 'new' }
  /** The contract declared a table there that Prisma doesn't manage, which is how a model was read from a view before a contract could declare one. */
  | { readonly kind: 'wasUnmanagedTable' }
  | { readonly kind: 'replacesTable'; readonly tableDropped: boolean }
  | { readonly kind: 'changed'; readonly differences: readonly string[] }
  | { readonly kind: 'becomesTable' };

const RUN_THE_FILE = 'Then run this file with `node`.';
const ORDER = 'Steps can be moved: a view has to come after the views it reads.';
const DROPS_MORE =
  'Dropping a view also drops its grants, and the indexes of a materialized view. Add the SQL that creates them again.';
const DELETE_WHEN_CREATED_ELSEWHERE =
  'Delete this step only if something else creates the view before this migration runs, in a new and empty database too.';

export function viewStepComment(sqlName: string, reason: ViewStepReason): string {
  const create = (statement: string) => [`  ${statement} ${sqlName} AS`, '  SELECT ...;'];
  const keepOrCreate = [
    ...create('CREATE OR REPLACE VIEW'),
    'or, for a materialized view:',
    ...create('CREATE MATERIALIZED VIEW IF NOT EXISTS'),
    `If a database has the view with other columns or types, begin the string with DROP VIEW IF EXISTS ${sqlName}; or, for a materialized view, DROP MATERIALIZED VIEW IF EXISTS ${sqlName}; so that it is created anew. ${DROPS_MORE}`,
  ];
  switch (reason.kind) {
    case 'new':
      return [
        `View ${sqlName} is new to the contract. Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL.`,
        'This also works on a database that has the view already, with these columns:',
        ...keepOrCreate,
        DELETE_WHEN_CREATED_ELSEWHERE,
        ORDER,
        RUN_THE_FILE,
      ].join('\n');
    case 'wasUnmanagedTable':
      return [
        `The contract declared ${sqlName} as a table that Prisma doesn't manage, and now declares it as a view. Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL.`,
        'This keeps a view that the database has already, and creates it in a database without it:',
        ...keepOrCreate,
        'If a database has a table under this name, drop or rename that table first.',
        DELETE_WHEN_CREATED_ELSEWHERE,
        ORDER,
        RUN_THE_FILE,
      ].join('\n');
    case 'replacesTable':
      return [
        reason.tableDropped
          ? `View ${sqlName} takes the place of the table of that name, which an earlier step of this migration drops.`
          : `View ${sqlName} takes the place of the table of that name. This migration doesn't drop that table, because its control policy doesn't let Prisma change it: drop or rename it before this step.`,
        "Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL:",
        ...create('CREATE VIEW'),
        'or, for a materialized view:',
        ...create('CREATE MATERIALIZED VIEW'),
        "Don't delete this step: without the view, the migration fails.",
        ORDER,
        RUN_THE_FILE,
      ].join('\n');
    case 'changed':
      return [
        `The declaration of view ${sqlName} changed: ${reason.differences.join('; ')}.`,
        'If the view in the database was right all along and only the declaration is corrected, delete this step.',
        "Otherwise replace placeholder(...) with a string that holds your SQL, because Prisma doesn't change views:",
        `  DROP VIEW ${sqlName};`,
        ...create('CREATE VIEW'),
        'or, for a materialized view:',
        `  DROP MATERIALIZED VIEW ${sqlName};`,
        ...create('CREATE MATERIALIZED VIEW'),
        DROPS_MORE,
        'If other views read this one, drop them with it, as in DROP VIEW a, b, and create them again after it.',
        'If this migration drops or changes a table, a column or an enum type that the view uses, PostgreSQL refuses while the view exists. Then drop the view in a `rawSql` step of its own before that change, and only create it here.',
        RUN_THE_FILE,
      ].join('\n');
    case 'becomesTable':
      return [
        `The contract declares ${sqlName} as a table now, and as a view before. The table can't be created while the view has its name. Prisma doesn't drop views, so replace placeholder(...) with a string that holds your SQL:`,
        `  DROP VIEW IF EXISTS ${sqlName};`,
        'or, for a materialized view:',
        `  DROP MATERIALIZED VIEW IF EXISTS ${sqlName};`,
        'If other views read this one, drop them with it, as in DROP VIEW a, b, and create them again after the step that creates the table.',
        "Don't delete or move this step: it has to come before the table is created.",
        RUN_THE_FILE,
      ].join('\n');
  }
}
