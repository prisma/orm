import type { ViewTexts } from '@internal/family-sql/control';

/** Prisma doesn't record whether a view is materialized, so the advice gives both. One statement drops views that read each other, in any order. */
export const POSTGRES_VIEW_TEXTS: ViewTexts = {
  dropViews: (sqlNames) =>
    `\`DROP VIEW ${sqlNames.join(', ')}\` (write DROP MATERIALIZED VIEW for a materialized one, and name every other view that reads what you drop)`,
  tablesComeFirst: "a view can't exist before the tables it reads",
  beforeTheView:
    "Before the view, create what it needs and the database lacks: its schema, and the enum types it returns. If something else has the view's name, drop or rename that first.",
  whatAViewUses: 'a table, a column or an enum type',
  whenAViewReadsAChange: 'PostgreSQL keeps what a view reads from changing',
};

/** Why a view's step is in the migration: `new` when no migration made the view, though a database may have it. */
export type ViewStepReason =
  | { readonly kind: 'new' }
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
        `From this migration on, the database has to have view ${sqlName}. Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL.`,
        'This keeps a view that a database has already, with these columns, also one that the contract declared as a table so far. It creates the view in a database without it:',
        ...keepOrCreate,
        'If a database has a table or something else under this name, drop or rename that first.',
        DELETE_WHEN_CREATED_ELSEWHERE,
        ORDER,
        RUN_THE_FILE,
      ].join('\n');
    case 'replacesTable':
      return [
        reason.tableDropped
          ? `View ${sqlName} takes the place of the table of that name, which an earlier step of this migration drops.`
          : `View ${sqlName} takes the name that a table had so far. If the table still has it when this step runs, drop or rename the table before.`,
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
        `The contract declares ${sqlName} as a table now, and as a view before. The table can't have the name while the view has it. Prisma doesn't drop views, so replace placeholder(...) with a string that holds your SQL:`,
        `  DROP VIEW IF EXISTS ${sqlName};`,
        'or, for a materialized view:',
        `  DROP MATERIALIZED VIEW IF EXISTS ${sqlName};`,
        'If other views read this one, drop them with it, as in DROP VIEW a, b, and create them again after the table has its name.',
        "Don't delete or move this step: it has to come before the table gets its name.",
        RUN_THE_FILE,
      ].join('\n');
  }
}
