import type { ViewStepReason, ViewTexts } from '@internal/family-sql/control';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';

/** What MySQL and MariaDB do to a view whose table or column goes, as a sentence. */
const NOTHING_REFUSED =
  'MySQL and MariaDB drop a table or a column that a view reads without an error';

/** What to do when the server didn't let Prisma find out whether a view works. Nothing is known to be wrong with the view, so nobody should change it. */
export const UNCHECKED_VIEW_ADVICE =
  'Prisma has the server prepare a SELECT from each declared view, without running it. Give the user that Prisma connects as the right to SELECT from the view and, if the server has reached max_prepared_stmt_count, raise that; then run the command again.';

/** The names are quoted with backticks, so no text here puts the SQL itself in backticks. */
export const MYSQL_VIEW_TEXTS: ViewTexts = {
  dropViews: (sqlNames) =>
    `DROP VIEW IF EXISTS ${sqlNames.join(', ')} (also name every other view that reads what you drop)`,
  tablesComeFirst: "a view can't be created before the tables it reads",
  beforeTheView: "If something else has the view's name, drop or rename that first.",
  whatAViewUses: 'a table or a column',
  whenAViewReadsAChange: `${NOTHING_REFUSED}, and leave the view broken`,
  whenAViewIsUnchecked: UNCHECKED_VIEW_ADVICE,
  whenARemovedViewIsBroken: `${NOTHING_REFUSED}. So a plan that drops one ends with a check that the view can still be read, and fails if it can't.`,
};

const RUN_THE_FILE = 'Then run this file with `node`.';
const RUNS_AGAIN =
  'MySQL and MariaDB keep what ran before a failure, and the next `prisma db migrate` runs this step again, so its SQL has to work a second time, as this does.';
const OPTIONS =
  'Repeat the DEFINER, SQL SECURITY and WITH CHECK OPTION of a view that has them, because this resets them. SHOW CREATE VIEW prints them.';
const ONE_STATEMENT =
  'Each string holds one statement. Add an entry to `execute` for each further one.';
const ORDER = 'Steps can be moved: a view has to come after the views it reads.';
const DELETE_WHEN_CREATED_ELSEWHERE =
  'Delete this step only if something else creates the view before this migration runs, in a new and empty database too.';

export function viewStepComment(sqlName: string, reason: ViewStepReason): string {
  const create = [`  CREATE OR REPLACE VIEW ${sqlName} AS`, '  SELECT ...'];
  switch (reason.kind) {
    case 'new':
      return [
        `From this migration on, the database has to have view ${sqlName}. Prisma doesn't create views, so replace placeholder(...) with a string that holds your SQL.`,
        'This creates the view, and gives your SQL to one that a database has already, also one that the contract declared as a table so far:',
        ...create,
        OPTIONS,
        RUNS_AGAIN,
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
        ...create,
        RUNS_AGAIN,
        ONE_STATEMENT,
        "Don't delete this step: without the view, the migration fails.",
        ORDER,
        RUN_THE_FILE,
      ].join('\n');
    case 'changed':
      return [
        `The declaration of view ${sqlName} changed: ${reason.differences.join('; ')}.`,
        'If only the declaration is corrected, and earlier migrations already give the view these columns, in a new and empty database too, delete this step.',
        "Otherwise replace placeholder(...) with a string that holds your SQL, because Prisma doesn't change views:",
        ...create,
        OPTIONS,
        RUNS_AGAIN,
        ONE_STATEMENT,
        'If other views read this one, check that they still fit, and change them in steps after it.',
        RUN_THE_FILE,
      ].join('\n');
    case 'becomesTable':
      return [
        `The contract declares ${sqlName} as a table now, and as a view before. The table can't have the name while the view has it. Prisma doesn't drop views, so replace placeholder(...) with a string that holds your SQL:`,
        `  DROP VIEW IF EXISTS ${sqlName}`,
        'If other views read this one, name them in the same statement, as in DROP VIEW IF EXISTS a, b, and create them again in a step at the end.',
        'MySQL and MariaDB keep what ran before a failure. The next `prisma db migrate` then skips this step if the view is gone, and runs it again if not.',
        "Don't delete or move this step: it has to come before the table gets its name.",
        RUN_THE_FILE,
      ].join('\n');
    default: {
      const later: FutureCase = reason.kind;
      throw new InvariantError(`The step of a view has the reason "${later}".`);
    }
  }
}

/** What to do about views that a run broke. Nothing the run did is undone, so a view gets SQL for the tables as they are now. */
export interface BrokenViews {
  readonly sqlNames: readonly string[];
  /** Whether the contract marks all of them `observed`, so that somebody else has to repair them. */
  readonly observed: boolean;
}

function replaceStatements({ sqlNames }: BrokenViews): string {
  return sqlNames.map((sqlName) => `CREATE OR REPLACE VIEW ${sqlName} AS SELECT ...`).join(' and ');
}

/** `migration` is the one to change, in words, when the run applied migrations. */
export function brokenViewsAdvice(views: BrokenViews, migration: string | undefined): string {
  const cause = `${NOTHING_REFUSED}, and what this run changed stays changed.`;
  const replace = replaceStatements(views);
  if (views.observed) {
    return `${cause} The contract marks the view observed, so running the command again goes on and records the database as it is. Tell the owner of the view, who has to give it SQL that fits the tables as they are now, with ${replace}. Until then \`prisma db verify\` names it in a warning, and \`prisma db verify --schema-only\` says why.`;
  }
  const [it, each] = views.sqlNames.length === 1 ? ['the view', ''] : ['each view', ' for each'];
  const advice =
    migration === undefined
      ? `Run ${replace} yourself; then run this command again.`
      : `In the migration.ts of ${migration}, add a \`rawSql\` step${each} after the change that breaks it, with ${replace}. Run the file with \`node\`, and run \`prisma db migrate\` again, which skips the changes that are there already. If it is the migration of an extension, or another database has applied it, leave the file alone and run the SQL yourself before you run the command again.`;
  return `${cause} Give ${it} SQL that fits the tables as they are now. ${advice}`;
}

/** What to add to the error of a run that stopped for another reason and had broken views by then. */
export function alsoBrokenViewsNote(views: BrokenViews, reasons: readonly string[]): string {
  const them = views.sqlNames.length === 1 ? 'it' : 'them';
  const next = views.observed
    ? `The contract marks ${them} observed, so the next run goes on without a word about ${them}: tell the owner. \`prisma db verify\` warns until ${them === 'it' ? 'it' : 'they'} can be read.`
    : `Unless a later step gives ${them} SQL that fits the tables as they are now, do that with ${replaceStatements(views)}.`;
  return `This run has also broken ${views.sqlNames.join(', ')}, because what it changed before the failure stays: ${reasons.join('; ')}. ${next}`;
}

/** What to do when an operation fails that is in no last migration of a run: the run may repeat one that stopped, and MySQL records a run only at its end. */
export const RUNS_AGAIN_ADVICE =
  'If an earlier `prisma db migrate` stopped in a later migration, what it had changed stayed, and this migration runs again. The later migration may have changed what this step needs. Undo that by hand: create again what it dropped, for which an empty column or table is enough, and drop or rename what has the name of this table or view now. Dropping a table deletes its rows, so keep those you need. Then run `prisma db migrate` again: the later migration makes its change once more. A database that was empty before can be created anew instead.';
