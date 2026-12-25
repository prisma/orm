import type { ViewTexts } from '@internal/family-sql/control';
import { jsonToTsSource } from '@internal/ts-render';

/** SQLite has no statement that drops several views. */
export const SQLITE_VIEW_TEXTS: ViewTexts = {
  dropViews: (sqlNames) =>
    `${sqlNames.map((sqlName) => `\`DROP VIEW ${sqlName}\``).join(' and ')} (also drop every other view that reads the same table or ${sqlNames.length === 1 ? 'this view' : 'one of these views'}, and give each statement an entry of its own in a migration's \`execute\`)`,
  tablesComeFirst: "a view can't be read before the tables it reads exist",
  beforeTheView: "If something else has the view's name, drop or rename that first.",
  whatAViewUses: 'a table or a column',
  whenAViewReadsAChange:
    "SQLite can't rebuild a table that a view reads, which most changes of a column need, nor drop a column that a view reads",
  whenARemovedViewIsBroken:
    "SQLite itself drops a table that a view reads without an error. So a plan that drops a table ends with a step that reads the view, and fails if the view can't be read.",
};

/** The texts for a view that a dropped table leaves unreadable: SQLite itself refuses nothing there. */
export const SQLITE_DROPPED_TABLE_TEXTS: ViewTexts = {
  ...SQLITE_VIEW_TEXTS,
  whenAViewReadsAChange:
    'SQLite drops a table that a view reads, and the view then fails when it is read',
};

/** Why a view's step is in the migration: `new` when no migration made the view, though a database may have it. */
export type ViewStepReason =
  | { readonly kind: 'new' }
  | { readonly kind: 'replacesTable'; readonly tableDropped: boolean }
  | { readonly kind: 'changed'; readonly differences: readonly string[] }
  | { readonly kind: 'becomesTable' };

const RUN_THE_FILE = 'Then run this file with `node`.';
const ONE_STATEMENT =
  'Each string holds one statement, because Prisma runs only the first one of a string on SQLite. Add an entry to `execute` for each further statement.';
const ORDER =
  "Keep this step after the changes to tables: SQLite refuses most of them while a view can't be read.";
const DROPS_TRIGGERS =
  'Dropping a view also drops its triggers. Add entries that create them again.';
const DELETE_WHEN_CREATED_ELSEWHERE =
  'Delete this step only if something else creates the view before this migration runs, in a new and empty database too.';

export function viewStepComment(sqlName: string, reason: ViewStepReason): string {
  const create = (statement: string) => [`  ${statement} ${sqlName} AS`, '  SELECT ...'];
  const dropEntry = `  { description: 'Drop the old view', sql: ${jsonToTsSource(`DROP VIEW IF EXISTS ${sqlName}`)} },`;
  switch (reason.kind) {
    case 'new':
      return [
        `From this migration on, the database has to have view ${sqlName}. Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL.`,
        'This keeps a view that a database has already, also one that the contract declared as a table so far. It creates the view in a database without it:',
        ...create('CREATE VIEW IF NOT EXISTS'),
        'If a database has the view with other columns or other SQL, put this entry first in `execute`, so that the view is created anew:',
        dropEntry,
        DROPS_TRIGGERS,
        ONE_STATEMENT,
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
        ONE_STATEMENT,
        "Don't delete this step: without the view, the migration fails.",
        ORDER,
        RUN_THE_FILE,
      ].join('\n');
    case 'changed':
      return [
        `The declaration of view ${sqlName} changed: ${reason.differences.join('; ')}.`,
        'If the view in the database was right all along and only the declaration is corrected, delete this step.',
        "Otherwise replace each placeholder(...) with a string that holds your SQL, because Prisma doesn't change views. The first drops the view:",
        `  DROP VIEW ${sqlName}`,
        'and the second creates it again:',
        ...create('CREATE VIEW'),
        ONE_STATEMENT,
        DROPS_TRIGGERS,
        'If this migration recreates a table that the view reads, or drops a column that the view reads, SQLite refuses that while the view exists. Then move the entry that drops the view into a `rawSql` step of its own before that change, together with one for each other view that reads the table, and create them all here.',
        RUN_THE_FILE,
      ].join('\n');
    case 'becomesTable':
      return [
        `The contract declares ${sqlName} as a table now, and as a view before. The table can't have the name while the view has it. Prisma doesn't drop views, so replace placeholder(...) with a string that holds your SQL:`,
        `  DROP VIEW IF EXISTS ${sqlName}`,
        'If other views read this one, drop them too, in entries of their own, and create them again in a step at the end.',
        "Don't delete or move this step: it has to come before the table gets its name.",
        RUN_THE_FILE,
      ].join('\n');
  }
}
