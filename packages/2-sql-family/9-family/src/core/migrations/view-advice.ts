/** What the advice about views says differently for each database. */
export interface ViewTexts {
  /** The SQL that drops views, given by the names SQL uses for them, and a reminder of the views that read these. It stands wherever a user drops a view, also where nothing else changes. */
  readonly dropViews: (sqlNames: readonly string[]) => string;
  /** Why an empty database can't have the view first, as in "a view can't exist before the tables it reads". */
  readonly tablesComeFirst: string;
  /** What has to be there or out of the way before the view is created, as whole sentences. */
  readonly beforeTheView: string;
  /** What a view can use that a plan can drop or change, as in "a table, a column or an enum type". */
  readonly whatAViewUses: string;
  /** What happens when a plan changes something that a view reads, as a clause. */
  readonly whenAViewReadsAChange: string;
  /** Whether a view can be in the way of a change to something it doesn't read. Then a view is dropped before a change in any case. */
  readonly viewsBlockOtherChanges?: boolean;
  /** How to let Prisma find out whether a view works, as whole sentences, where a database can refuse to tell. */
  readonly whenAViewIsUnchecked?: string;
  /** What happens to a view that left the contract when the plan drops what it uses, as a sentence, where the database doesn't refuse that. */
  readonly whenARemovedViewIsBroken?: string;
}

interface NamedView {
  /** The view's name as SQL writes it. */
  readonly sqlName: string;
}

const FILL_AND_APPLY =
  'write the SQL that creates the view into that step, run the file with `node`, and apply the migration with `prisma db migrate`.';

export function dropViewsText(views: readonly NamedView[], texts: ViewTexts): string {
  return texts.dropViews(views.map(({ sqlName }) => sqlName));
}

/** How to go on when only views differ. */
export function onlyViewsDifferAdvice(texts: ViewTexts): string {
  return `Prisma never creates or changes a view. Create or change each view with your own SQL so that it matches the contract, or correct its declaration in the contract source and run \`prisma contract emit\`; then run this command again. ${texts.beforeTheView}`;
}

/** How to build an empty database, where no view can be read before the tables it reads exist. */
export function emptyDatabaseAdvice(texts: ViewTexts): string {
  return `Prisma never creates a view, and ${texts.tablesComeFirst}, so build an empty database with migrations. Run \`prisma migration plan\`, with \`--from @empty\` if the project has no migrations yet: a migration it writes has a step for each view in its migration.ts. Then ${FILL_AND_APPLY} If the migrations on disk already lead to this contract, run only \`prisma db migrate\`.`;
}

/** The way that works for every database `db init` or `db update` changes: everything but the view, then the view, then both. */
function withoutViewsFirst(
  views: readonly NamedView[],
  onlyIfInTheWay: boolean,
  texts: ViewTexts,
): string {
  const [it, them] = views.length === 1 ? ['the view', 'it'] : ['the views', 'them'];
  const readers =
    texts.viewsBlockOtherChanges === true ? '' : ` and what this run changes is read by ${them}`;
  const condition = onlyIfInTheWay ? `, if the database has ${them}${readers}` : '';
  return `take ${it} out of the contract source, run \`prisma contract emit\`, drop ${them} with ${dropViewsText(views, texts)}${condition}, and run this command. Then create or replace ${it} with your own SQL, put ${them} back into the contract source, run \`prisma contract emit\`, and run this command again. ${texts.beforeTheView}`;
}

/** The two ways to change tables and views together, by what the user changes the database with. A migration can start only from a contract the project has recorded, so without `inMigration` only the other way is given. */
function tablesAndViewsAdvice(inMigration: string | undefined, without: string): string {
  return inMigration === undefined
    ? `${without.charAt(0).toUpperCase()}${without.slice(1)}`
    : `If you change this database with \`prisma db migrate\`: ${inMigration} If you change it with \`prisma db update\`: ${without}`;
}

/** How to go on when a view is missing or differs and the run would also change other things. `migrationHasSteps` says whether a planned migration would have a step for each view. */
export function pendingChangesAdvice(
  views: readonly NamedView[],
  migrationHasSteps: boolean,
  texts: ViewTexts,
): string {
  return `Prisma never creates or changes a view, and this run would also change other things, which a view may read. ${tablesAndViewsAdvice(
    migrationHasSteps
      ? `run \`prisma migration plan\`, unless a migration on disk already leads to this contract. Each view has a step in the migration.ts of the migration that adds or changes it: ${FILL_AND_APPLY}`
      : undefined,
    withoutViewsFirst(views, true, texts),
  )}`;
}

export interface BlockingViewsAdviceInput {
  readonly views: readonly NamedView[];
  /** The other objects in the way, as a list in words, such as `function f()`. */
  readonly others: string | undefined;
  /** The migration to change, in words, such as `migration "20260101T1200_init"`, when one failed. */
  readonly migration: string | undefined;
  /** Whether `migration plan` would write a migration for the change: not when the database is signed with the contract the run goes to, and has only drifted from it. */
  readonly offerMigration: boolean;
  /** What the step of the migration is that the views are in the way of. */
  readonly step: string;
  readonly texts: ViewTexts;
}

/** How to go on when a view that Prisma's contract declares reads what an operation changes. It is for a database that undoes the whole run when an operation fails: only there can the failed migration be changed and run again. Dropping the view by hand and running the command again would not help there, because `db update` refuses while a declared view is missing, and `db migrate` rolls back. A database that keeps the operations before the failure needs advice of its own. */
export function declaredViewsBlockAdvice(input: BlockingViewsAdviceInput): string {
  const { views, texts, step } = input;
  const them = views.length === 1 ? 'it' : 'them';
  const others =
    input.others === undefined
      ? ''
      : ` Also drop or change ${input.others} in the database yourself.`;
  const drops = dropViewsText(views, texts);
  const steps = `add a \`rawSql\` step before ${step}, which drops ${them} with ${drops}. After ${step}, create again each dropped view that the contract still declares, and a view after the views it reads.`;
  const advice =
    input.migration === undefined
      ? tablesAndViewsAdvice(
          input.offerMigration
            ? `run \`prisma migration plan\`, unless a migration on disk already makes this change. In that migration's migration.ts, add a \`rawSql\` step before the change, which drops ${them} with ${drops}, and one after the change that creates ${them} again; run the file with \`node\`, and apply the migration with \`prisma db migrate\`.`
            : undefined,
          withoutViewsFirst(views, false, texts),
        )
      : `If no other database has applied ${input.migration}, change its migration.ts: ${steps} Then run the file with \`node\`, and run \`prisma db migrate\` again.`;
  return `${texts.whenAViewReadsAChange}, and Prisma never drops a view. ${advice}${others}`;
}
