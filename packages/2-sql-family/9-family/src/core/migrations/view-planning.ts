import type { Contract } from '@internal/contract/types';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { diffSchemas, issueOutcome } from '@internal/framework-components/control';
import type { SqlStorage, StorageView } from '@internal/sql-contract/types';
import { type SqlSchemaIRNode, SqlViewColumnIR, SqlViewIR } from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import type { NonExhaustive } from '@internal/utils/types';
import type { SqlPlannerConflict } from './types';
import {
  dropViewsText,
  emptyDatabaseAdvice,
  onlyViewsDifferAdvice,
  pendingChangesAdvice,
  type ViewTexts,
} from './view-advice';

/** Where a view is in the database a plan changes, after the plan's renames. */
export interface ViewPlace {
  /** The schema the view is in; one name for all views where the database has no schemas. */
  readonly schema: string;
  readonly name: string;
}

/** A view a contract declares. */
export interface DeclaredView {
  readonly namespaceId: string;
  readonly name: string;
  readonly control: StorageView['control'];
  /** The view's name as SQL writes it. */
  readonly sqlName: string;
}

/** Why a view has a step in which the user writes SQL. */
export type ViewStepReason = NonExhaustive<
  /** No migration made the view, though a database may have it. */
  | { readonly kind: 'new' }
  /** The view has the name that a table Prisma manages had; `tableDropped` says whether the plan drops that table. */
  | { readonly kind: 'replacesTable'; readonly tableDropped: boolean }
  /** The declaration changed, as `differences` says in words. */
  | { readonly kind: 'changed'; readonly differences: readonly string[] }
  /** A table takes the view's name, so the view has to be dropped before every other operation. */
  | { readonly kind: 'becomesTable' },
  'kind'
>;

export interface ViewPlanningInput<View extends DeclaredView, Step> {
  readonly contract: Contract<SqlStorage>;
  readonly fromContract: Contract<SqlStorage> | null;
  /** Whether the plan starts from a contract, as `migration plan` does, and not from a database, as `db init` and `db update` do. */
  readonly startsFromContract: boolean;
  /** What differs in the views and their columns. */
  readonly viewIssues: readonly SchemaDiffIssue[];
  /** The views the end tree has, in the order their steps get. */
  readonly expected: readonly { readonly place: ViewPlace; readonly view: SqlViewIR }[];
  /** A view of the tree the origin contract describes, by the place it has there. */
  readonly originView: (origin: ViewPlace) => SqlViewIR | undefined;
  /** Whether the plan does anything but views. */
  readonly hasOtherChanges: boolean;
  readonly databaseHasTables: boolean;
  /** The view a diff path leads to or through. */
  readonly placeOf: (path: readonly string[]) => ViewPlace | undefined;
  /** The place a view had before the plan's renames. */
  readonly originPlace: (place: ViewPlace) => ViewPlace;
  readonly declaredView: (
    contract: Contract<SqlStorage> | null,
    place: ViewPlace,
  ) => View | undefined;
  readonly declaresTable: (contract: Contract<SqlStorage>, place: ViewPlace) => boolean;
  /** Whether the origin contract declares a table that Prisma manages there. */
  readonly originDeclaresManagedTable: (origin: ViewPlace) => boolean;
  /** Whether the plan creates, renames or moves a table to this name. */
  readonly givesTableName: (place: ViewPlace) => boolean;
  readonly dropsTable: (place: ViewPlace) => boolean;
  /** The step in which the user writes a view's SQL. */
  readonly step: (view: View, reason: ViewStepReason) => Step;
  /** What else stays with a view that left the contract, as a clause after "leaves it in the database". */
  readonly staysWith?: (place: ViewPlace) => string;
  readonly texts: ViewTexts;
}

export interface PlannedViews<Step, View extends DeclaredView = DeclaredView> {
  /** The steps in which the user drops a view whose name a table takes, which come before every other call. */
  readonly drops: readonly Step[];
  /** The steps in which the user creates or changes a view, which come after every other call. */
  readonly steps: readonly Step[];
  readonly conflicts: readonly SqlPlannerConflict[];
  /** About the views that left the contract and stay. */
  readonly removedWarnings: readonly SqlPlannerConflict[];
  /** About the `observed` views that are missing or differ. */
  readonly differenceWarnings: readonly SqlPlannerConflict[];
  /** The views that left the contract and stay in the database. */
  readonly removed: readonly RemovedView<View>[];
}

/** What differs about one view: the view itself, or else its columns. */
interface ViewDifference {
  readonly place: ViewPlace;
  readonly issues: readonly SchemaDiffIssue[];
}

/** A view of the start tree that the origin contract declares and the destination doesn't; `view` has the names of the origin contract, and `place` is where it is after the plan's renames. */
export interface RemovedView<View extends DeclaredView = DeclaredView> {
  readonly view: View;
  readonly place: ViewPlace;
}

/**
 * What a plan does about the views a contract declares, which it never creates, changes or drops. Planned from a contract, as `migration plan` does, each new or changed view gets a step for the user's SQL, and so does one whose name a table takes. Planned from a database, as `db init` and `db update` do, a view that is missing or differs refuses the plan, because the check after the change would fail anyway. An `observed` view gets no step while it stays one, and warns instead of refusing.
 */
export function planViews<View extends DeclaredView, Step>(
  input: ViewPlanningInput<View, Step>,
): PlannedViews<Step, View> {
  const differences = viewDifferences(input);
  const left = leftViews(input, differences);
  const inTheWay = left.filter(({ place }) => input.givesTableName(place));
  const dropped = new Set(inTheWay.map(({ view }) => view.sqlName));
  // A database also holds views that only an extension declares, which are not this plan's to mention, and a model that is now declared as a table over its view keeps it.
  const removed = left.filter(
    ({ view, place }) => !dropped.has(view.sqlName) && !input.declaresTable(input.contract, place),
  );
  const removedWarnings = removed
    .filter(({ view }) => view.control === 'external')
    .map((view) => removedViewWarning(input, view));
  if (input.startsFromContract) {
    return {
      drops: inTheWay.map(({ view }) => input.step(view, { kind: 'becomesTable' })),
      steps: createSteps(input, differences),
      conflicts: [],
      removedWarnings,
      differenceWarnings: [],
      removed,
    };
  }
  const differing = differences.flatMap(({ place, issues: all }) => {
    const view = input.declaredView(input.contract, place);
    const issues = all.filter((issue) => issueOutcome(issue) !== 'not-expected');
    return view === undefined || issues.length === 0 ? [] : [{ view, place, issues }];
  });
  const refused = differing.filter(({ view }) => view.control !== 'observed');
  return {
    drops: [],
    steps: [],
    conflicts: [
      ...inTheWay.map((view) => viewInTheWayOfTable(input, view)),
      ...refused.map(({ view, issues }, index) => ({
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED' as const,
        summary: differenceSummary(view, issues),
        ...(index === 0 ? { why: refusalAdvice(input, refused) } : {}),
        location: viewLocation(view),
      })),
    ],
    removedWarnings,
    differenceWarnings: differing
      .filter(({ view }) => view.control === 'observed')
      .map(({ view, issues }) => ({
        kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY' as const,
        summary: differenceSummary(view, issues),
        why: "The contract marks the view observed, so this doesn't stop the command.",
        location: viewLocation(view),
      })),
    removed,
  };
}

type AnyInput = ViewPlanningInput<DeclaredView, unknown>;

function nodeOf(node: SchemaDiffIssue['expected']): SqlSchemaIRNode | undefined {
  return node === undefined
    ? undefined
    : blindCast<SqlSchemaIRNode, 'every node of a SQL diff tree is a SqlSchemaIRNode'>(node);
}

function viewColumnOf(node: SchemaDiffIssue['expected']): SqlViewColumnIR | undefined {
  const schemaNode = nodeOf(node);
  return schemaNode !== undefined && SqlViewColumnIR.is(schemaNode) ? schemaNode : undefined;
}

function viewOf(node: SchemaDiffIssue['expected']): SqlViewIR | undefined {
  const schemaNode = nodeOf(node);
  return schemaNode !== undefined && SqlViewIR.is(schemaNode) ? schemaNode : undefined;
}

function samePlace(left: ViewPlace, right: ViewPlace): boolean {
  return left.schema === right.schema && left.name === right.name;
}

function viewDifferences(
  input: Pick<AnyInput, 'viewIssues' | 'placeOf'>,
): readonly ViewDifference[] {
  const byView = new Map<string, ViewDifference>();
  for (const issue of input.viewIssues) {
    const place = input.placeOf(issue.path);
    if (place === undefined) continue;
    const key = JSON.stringify([place.schema, place.name]);
    byView.set(key, { place, issues: [...(byView.get(key)?.issues ?? []), issue] });
  }
  return [...byView.values()].map((difference) => {
    const ofView = difference.issues.filter(
      ({ expected, actual }) => viewOf(expected ?? actual) !== undefined,
    );
    return ofView.length === 0 ? difference : { ...difference, issues: ofView };
  });
}

function viewLocation({ namespaceId, name }: DeclaredView) {
  return { namespaceId, entityKind: 'view', entityName: name };
}

/** A step for each `external` view that no migration has made yet, or whose declared columns change. */
function createSteps<View extends DeclaredView, Step>(
  input: ViewPlanningInput<View, Step>,
  differences: readonly ViewDifference[],
): readonly Step[] {
  return input.expected.flatMap(({ place, view: after }) => {
    const view = input.declaredView(input.contract, place);
    if (view === undefined || view.control === 'observed') return [];
    const origin = input.declaredView(input.fromContract, input.originPlace(place));
    if (origin === undefined || origin.control === 'observed') {
      return [
        input.step(
          view,
          input.originDeclaresManagedTable(input.originPlace(place))
            ? { kind: 'replacesTable', tableDropped: input.dropsTable(place) }
            : { kind: 'new' },
        ),
      ];
    }
    if (origin.name !== view.name) {
      const before = input.originView(input.originPlace(place));
      const differences = [
        `its name changes from "${origin.name}" to "${view.name}"`,
        ...(before === undefined ? [] : columnChanges(before, after)),
      ];
      return [input.step(view, { kind: 'changed', differences })];
    }
    const issues = differences.find((difference) => samePlace(difference.place, place))?.issues;
    return issues === undefined
      ? []
      : [input.step(view, { kind: 'changed', differences: issues.map(declarationChange) })];
  });
}

/** How the columns of a view changed whose name changes only in letter case, which the database takes for one name and the diff for two. */
function columnChanges(before: SqlViewIR, after: SqlViewIR): readonly string[] {
  const renamed = new SqlViewIR({ name: after.name, columns: before.columns });
  return diffSchemas(after, renamed).map(declarationChange);
}

type OriginInput = Pick<AnyInput, 'fromContract' | 'originPlace' | 'declaredView'>;

/** Whether no migration up to the origin contract has a step for the view: that contract doesn't declare it, or declares it `observed`. */
function isNewToMigrations(input: OriginInput, place: ViewPlace): boolean {
  const origin = input.declaredView(input.fromContract, input.originPlace(place));
  return origin === undefined || origin.control === 'observed';
}

/** How the declaration of one column changed. */
function declarationChange(issue: SchemaDiffIssue): string {
  const from = viewColumnOf(issue.actual);
  const to = viewColumnOf(issue.expected);
  if (to === undefined) return `column "${from?.name}" is gone`;
  if (from === undefined) return `column "${to.name}" of type ${declaredType(to)} is new`;
  return `column "${to.name}" changes from ${declaredType(from)} to ${declaredType(to)}`;
}

function declaredType({ typeText, many }: SqlViewColumnIR): string {
  return `${typeText}${many === true ? '[]' : ''}`;
}

/** What differs, as a fact: the advice for the run is the conflict's `why`. */
function differenceSummary(view: DeclaredView, issues: readonly SchemaDiffIssue[]): string {
  return [
    `View ${view.sqlName} doesn't match the contract.`,
    ...issues.map((issue) => differenceFact(issue, view.name)),
  ].join(' ');
}

function differenceFact(
  { expected, actual, explanation }: SchemaDiffIssue,
  viewName: string,
): string {
  if (actual === undefined) {
    const column = viewColumnOf(expected);
    return column === undefined
      ? `The database has no view "${viewName}".`
      : `The view has no column "${column.name}".`;
  }
  const { occupiedBy, unreadable, unchecked } = viewOf(actual) ?? {};
  if (occupiedBy !== undefined) return `The database has this under its name: ${occupiedBy}.`;
  if (unchecked !== undefined)
    return `The database has the view, but Prisma can't tell whether it works: ${unchecked}.`;
  if (unreadable !== undefined)
    return `The database has the view and can't read it: ${unreadable}.`;
  return explanation?.text ?? '';
}

interface RefusedView {
  readonly view: DeclaredView;
  readonly place: ViewPlace;
  readonly issues: readonly SchemaDiffIssue[];
}

function refusalAdvice(
  input: OriginInput &
    Pick<AnyInput, 'hasOtherChanges' | 'databaseHasTables' | 'expected' | 'originView' | 'texts'>,
  refused: readonly RefusedView[],
): string {
  const { whenAViewIsUnchecked } = input.texts;
  const isUnchecked = refused.some(({ issues }) =>
    issues.some(({ actual }) => viewOf(actual)?.unchecked !== undefined),
  );
  // Until Prisma can look at the view, nobody knows whether anything about it has to change.
  if (isUnchecked && whenAViewIsUnchecked !== undefined) return whenAViewIsUnchecked;
  if (!input.hasOtherChanges) return onlyViewsDifferAdvice(input.texts);
  if (input.fromContract === null && !input.databaseHasTables) {
    return emptyDatabaseAdvice(input.texts);
  }
  return pendingChangesAdvice(
    refused.map(({ view }) => view),
    input.fromContract !== null && refused.every(({ place }) => migrationHasStep(input, place)),
    input.texts,
  );
}

/** Whether `migration plan`, from the origin contract, would leave a step for the view: it leaves none for a view that both contracts declare alike. */
function migrationHasStep(
  input: OriginInput & Pick<AnyInput, 'expected' | 'originView'>,
  place: ViewPlace,
): boolean {
  if (isNewToMigrations(input, place)) return true;
  const before = input.originView(input.originPlace(place));
  const after = input.expected.find((candidate) => samePlace(candidate.place, place))?.view;
  return before === undefined || after === undefined || diffSchemas(after, before).length > 0;
}

function leftViews<View extends DeclaredView, Step>(
  input: ViewPlanningInput<View, Step>,
  differences: readonly ViewDifference[],
): readonly RemovedView<View>[] {
  return differences.flatMap(({ place, issues }) => {
    const [issue] = issues;
    if (issue === undefined || issueOutcome(issue) !== 'not-expected') return [];
    const live = viewOf(issue.actual);
    if (live === undefined || live.occupiedBy !== undefined) return [];
    // A database can take two names for one, so the contract may still declare the view.
    if (input.declaredView(input.contract, place) !== undefined) return [];
    const view = input.declaredView(input.fromContract, input.originPlace(place));
    return view === undefined ? [] : [{ view, place }];
  });
}

function removedViewWarning(
  { staysWith, texts }: Pick<AnyInput, 'staysWith' | 'texts'>,
  { view, place }: RemovedView,
): SqlPlannerConflict {
  const broken =
    texts.whenARemovedViewIsBroken === undefined ? '' : ` ${texts.whenARemovedViewIsBroken}`;
  return {
    kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
    summary: `View ${view.sqlName} is no longer in the contract, and this plan leaves it in the database${staysWith?.(place) ?? ''}.`,
    why: `Prisma never drops a view. To drop it, run ${dropViewsText([view], texts)} yourself. If this plan drops or changes ${texts.whatAViewUses} that the view uses, the view has to be dropped before that: for a migration, in a \`rawSql\` step before the change.${broken}`,
    location: viewLocation(view),
  };
}

/** The refusal names the view as the database has it, because nothing is renamed yet. */
function viewInTheWayOfTable(
  { texts }: Pick<AnyInput, 'texts'>,
  { view }: RemovedView,
): SqlPlannerConflict {
  return {
    kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
    summary: `A table cannot have the name of view ${view.sqlName} yet: the contract declared that view before, and the database has it.`,
    why: `Prisma never drops a view. Drop it with ${dropViewsText([view], texts)}; then run this command again.`,
    location: { namespaceId: view.namespaceId, entityKind: 'table', entityName: view.name },
  };
}
