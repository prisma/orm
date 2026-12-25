import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqlPlannerConflict } from '@internal/family-sql/control';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { diffSchemas, issueOutcome } from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { SqlViewColumnIR, SqlViewIR } from '@internal/sql-schema-ir/types';
import { ownEntry } from '../own-entry';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { SqlSchemaDiffNode } from '../schema-ir/schema-node-kinds';
import { quoteIdentifier } from '../sql-utils';
import { sqlNameOf } from './bound-schema';
import {
  type DeclaredView,
  declaredViewAt,
  declaresManagedTableAt,
  declaresTableAt,
  entriesInSchema,
} from './declared-view';
import {
  CreateTableCall,
  DropTableCall,
  type PostgresOpFactoryCall,
  RenameTableCall,
  SetTableSchemaCall,
  ViewSqlCall,
} from './op-factory-call';
import { ddlSchemaOfCallSchema } from './resolve-ddl-schema';
import {
  dropViewsText,
  EMPTY_DATABASE_ADVICE,
  ONLY_VIEWS_DIFFER_ADVICE,
  pendingChangesAdvice,
  type ViewStepReason,
  viewStepComment,
} from './view-advice';

type ViewIssue = SchemaDiffIssue<SqlSchemaDiffNode>;

/** What differs about one view, by the live schema it is in: the view itself, or else its columns. */
interface ViewDifference {
  readonly ddlSchemaName: string;
  readonly name: string;
  readonly issues: readonly ViewIssue[];
}

export interface PlannedViews {
  /** The steps in which the user drops a view whose name a table takes, which come before every other call. */
  readonly drops: readonly ViewSqlCall[];
  /** The steps in which the user creates or changes a view, which come after every other call. */
  readonly steps: readonly ViewSqlCall[];
  readonly conflicts: readonly SqlPlannerConflict[];
  readonly warnings: readonly SqlPlannerConflict[];
}

export interface ViewPlanningInput {
  readonly contract: Contract<SqlStorage>;
  readonly fromContract: Contract<SqlStorage> | null;
  /** The start tree, after the renames of the plan. */
  readonly schema: PostgresDatabaseSchemaNode;
  readonly viewIssues: readonly ViewIssue[];
  /** The end tree. */
  readonly expected: PostgresDatabaseSchemaNode;
  /** The tree the origin contract describes, before the plan's renames. */
  readonly originTree: () => PostgresDatabaseSchemaNode;
  /** The schemas that leave the contract and stay in the database because a view is in them. */
  readonly schemasKeptForViews: readonly string[];
  /** The calls planned for everything but views. */
  readonly calls: readonly PostgresOpFactoryCall[];
  /** The name a live schema had before the plan's renames. */
  readonly originSchemaName: (ddlSchemaName: string) => string;
}

/**
 * What a plan does about the views a contract declares, which it never creates, changes or drops. Planned from a contract, as `migration plan` does, each new or changed view gets a step for the user's SQL, and so does one whose name a table takes. Planned from a database, as `db init` and `db update` do, a view that is missing or differs refuses the plan, because the check after the change would fail anyway. An `observed` view gets no step while it stays one, and warns instead of refusing.
 */
export function planViews(input: ViewPlanningInput): PlannedViews {
  const differences = viewDifferences(input.viewIssues);
  const inTheWay = viewsInTheWay(input, differences);
  const removed = removedViews(input, differences, inTheWay);
  const removedWarnings = [
    ...removed
      .filter(({ control }) => control === 'external')
      .map((view) => removedViewWarning(input, view)),
    ...keptSchemaWarnings(input, removed),
  ];
  if (input.schema.derivedFrom === 'contract') {
    return {
      drops: inTheWay.map(dropStep),
      steps: createSteps(input, differences),
      conflicts: [],
      warnings: removedWarnings,
    };
  }
  const declared = differences.flatMap((difference) => {
    const view = declaredViewAt(input.contract, difference.ddlSchemaName, difference.name);
    return view === undefined ? [] : [{ view, difference }];
  });
  const differing = declared.flatMap(({ view, difference }) => {
    const issues = difference.issues.filter((issue) => issueOutcome(issue) !== 'not-expected');
    return issues.length === 0 ? [] : [{ view, ddlSchemaName: difference.ddlSchemaName, issues }];
  });
  const refused = differing.filter(({ view }) => view.control !== 'observed');
  return {
    drops: [],
    steps: [],
    conflicts: [
      ...inTheWay.map(viewInTheWayOfTable),
      ...refused.map(({ view, issues }, index) => ({
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED' as const,
        summary: differenceSummary(view, issues),
        ...(index === 0
          ? {
              why: refusalAdvice(input, refused),
            }
          : {}),
        location: viewLocation(view),
      })),
    ],
    warnings: [
      ...removedWarnings,
      ...differing
        .filter(({ view }) => view.control === 'observed')
        .map(({ view, issues }) => ({
          kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY' as const,
          summary: differenceSummary(view, issues),
          why: "The contract marks the view observed, so this doesn't stop the command.",
          location: viewLocation(view),
        })),
    ],
  };
}

function viewDifferences(issues: readonly ViewIssue[]): readonly ViewDifference[] {
  const byView = new Map<string, ViewDifference>();
  for (const issue of issues) {
    const [, ddlSchemaName, name] = issue.path;
    if (ddlSchemaName === undefined || name === undefined) continue;
    const key = JSON.stringify([ddlSchemaName, name]);
    const earlier = byView.get(key)?.issues ?? [];
    byView.set(key, { ddlSchemaName, name, issues: [...earlier, issue] });
  }
  return [...byView.values()].map((difference) => {
    const ofView = difference.issues.filter((issue) => issue.path.length === 3);
    return ofView.length === 0 ? difference : { ...difference, issues: ofView };
  });
}

function viewLocation({ namespaceId, name }: DeclaredView) {
  return { namespaceId, entityKind: 'view', entityName: name };
}

/** A step for each `external` view that no migration has made yet, or whose declared columns change. */
function createSteps(
  input: ViewPlanningInput,
  differences: readonly ViewDifference[],
): readonly ViewSqlCall[] {
  return Object.values(input.expected.namespaces).flatMap(({ schemaName: ddlSchemaName, views }) =>
    Object.keys(views ?? {}).flatMap((name) => {
      const view = declaredViewAt(input.contract, ddlSchemaName, name);
      if (view === undefined || view.control === 'observed') return [];
      const isNew = isNewToMigrations(input, ddlSchemaName, name);
      const issues =
        differences.find(
          (difference) => difference.ddlSchemaName === ddlSchemaName && difference.name === name,
        )?.issues ?? [];
      if (!isNew && issues.length === 0) return [];
      const reason: ViewStepReason = isNew
        ? reasonForNew(input, ddlSchemaName, name)
        : { kind: 'changed', differences: issues.map(declarationChange) };
      return [
        new ViewSqlCall({
          schemaName: view.schemaName,
          viewName: name,
          change: isNew ? 'create' : 'replace',
          comment: viewStepComment(view.sqlName, reason),
        }),
      ];
    }),
  );
}

/** Whether no migration up to the origin contract has a step for the view: that contract doesn't declare it, or declares it `observed`. */
function isNewToMigrations(input: ViewPlanningInput, ddlSchemaName: string, name: string): boolean {
  const origin = declaredViewAt(input.fromContract, input.originSchemaName(ddlSchemaName), name);
  return origin === undefined || origin.control === 'observed';
}

function reasonForNew(
  input: ViewPlanningInput,
  ddlSchemaName: string,
  name: string,
): ViewStepReason {
  const originSchemaName = input.originSchemaName(ddlSchemaName);
  return declaresManagedTableAt(input.fromContract, originSchemaName, name)
    ? { kind: 'replacesTable', tableDropped: dropsTable(input.calls, ddlSchemaName, name) }
    : { kind: 'new' };
}

function dropStep({ view }: ViewInTheWay): ViewSqlCall {
  return new ViewSqlCall({
    schemaName: view.schemaName,
    viewName: view.name,
    change: 'drop',
    comment: viewStepComment(view.sqlName, { kind: 'becomesTable' }),
  });
}

function dropsTable(
  calls: readonly PostgresOpFactoryCall[],
  ddlSchemaName: string,
  name: string,
): boolean {
  return calls.some(
    (call) =>
      call instanceof DropTableCall &&
      call.tableName === name &&
      ddlSchemaOfCallSchema(call.schemaName) === ddlSchemaName,
  );
}

/** How the declaration of one column changed. */
function declarationChange(issue: ViewIssue): string {
  const { expected, actual } = issue;
  const from = actual !== undefined && SqlViewColumnIR.is(actual) ? actual : undefined;
  const to = expected !== undefined && SqlViewColumnIR.is(expected) ? expected : undefined;
  if (to === undefined) return `column "${from?.name}" is gone`;
  if (from === undefined) return `column "${to.name}" of type ${declaredType(to)} is new`;
  return `column "${to.name}" changes from ${declaredType(from)} to ${declaredType(to)}`;
}

function declaredType({ typeText, many }: SqlViewColumnIR): string {
  return `${typeText}${many === true ? '[]' : ''}`;
}

/** What differs, as a fact: the advice for the run is the conflict's `why`. */
function differenceSummary(view: DeclaredView, issues: readonly ViewIssue[]): string {
  return [
    `View ${view.sqlName} doesn't match the contract.`,
    ...issues.map((issue) => differenceFact(issue, view.name)),
  ].join(' ');
}

function differenceFact({ expected, actual, explanation }: ViewIssue, viewName: string): string {
  if (actual === undefined) {
    return expected !== undefined && SqlViewColumnIR.is(expected)
      ? `The view has no column "${expected.name}".`
      : `The database has no view "${viewName}".`;
  }
  return SqlViewIR.is(actual) && actual.occupiedBy !== undefined
    ? `The database has this under its name: ${actual.occupiedBy}.`
    : (explanation?.text ?? '');
}

interface RefusedView {
  readonly view: DeclaredView;
  readonly ddlSchemaName: string;
}

function refusalAdvice(input: ViewPlanningInput, refused: readonly RefusedView[]): string {
  if (input.calls.length === 0) return ONLY_VIEWS_DIFFER_ADVICE;
  const empty =
    input.fromContract === null &&
    Object.values(input.schema.namespaces).every(({ tables }) => Object.keys(tables).length === 0);
  if (empty) return EMPTY_DATABASE_ADVICE;
  return pendingChangesAdvice(
    refused.map(({ view }) => view),
    input.fromContract !== null && migrationHasSteps(input, refused),
  );
}

/** Whether `migration plan`, from the origin contract, would leave a step for each of the views: it leaves none for a view that both contracts declare alike. */
function migrationHasSteps(input: ViewPlanningInput, refused: readonly RefusedView[]): boolean {
  const origin = input.originTree();
  return refused.every(({ view: { name }, ddlSchemaName }) => {
    const before = viewIn(origin, input.originSchemaName(ddlSchemaName), name);
    const after = viewIn(input.expected, ddlSchemaName, name);
    return (
      isNewToMigrations(input, ddlSchemaName, name) ||
      before === undefined ||
      after === undefined ||
      diffSchemas(after, before).length > 0
    );
  });
}

function viewIn(
  tree: PostgresDatabaseSchemaNode,
  ddlSchemaName: string,
  name: string,
): SqlViewIR | undefined {
  return ownEntry(ownEntry(tree.namespaces, ddlSchemaName)?.views, name);
}

/** A view of the start tree that the origin contract declares and the destination doesn't, with the schema it is in now. */
interface RemovedView extends DeclaredView {
  readonly ddlSchemaName: string;
}

/** The views of the start tree that left the contract. A database also holds views that only an extension declares, which are not this plan's to mention, a model that is now declared as a table over its view keeps it, and one whose name the plan gives to a table is dropped by the user. */
function removedViews(
  input: ViewPlanningInput,
  differences: readonly ViewDifference[],
  inTheWay: readonly ViewInTheWay[],
): readonly RemovedView[] {
  const dropped = new Set(inTheWay.map(({ view }) => view.sqlName));
  return leftViews(input, differences)
    .filter(
      ({ view, ddlSchemaName }) =>
        !dropped.has(view.sqlName) && !declaresTableAt(input.contract, ddlSchemaName, view.name),
    )
    .map(({ view, ddlSchemaName }) => ({
      ...view,
      ddlSchemaName,
      sqlName: sqlNameOf(
        view.schemaName === UNBOUND_NAMESPACE_ID ? view.schemaName : ddlSchemaName,
        view.name,
      ),
    }));
}

/** A view whose name this plan gives to a table; `view` has the names of the origin contract. */
interface ViewInTheWay {
  readonly view: DeclaredView;
  readonly ddlSchemaName: string;
}

function viewsInTheWay(
  input: ViewPlanningInput,
  differences: readonly ViewDifference[],
): readonly ViewInTheWay[] {
  return leftViews(input, differences).filter(({ view, ddlSchemaName }) =>
    input.calls.some((call) => givesTableName(call, ddlSchemaName, view.name)),
  );
}

/** Whether a call gives a table this name: it creates, renames or moves one. */
function givesTableName(call: PostgresOpFactoryCall, ddlSchemaName: string, name: string): boolean {
  if (call instanceof SetTableSchemaCall) {
    return call.toSchemaName === ddlSchemaName && call.tableName === name;
  }
  return (
    (call instanceof CreateTableCall || call instanceof RenameTableCall) &&
    call.tableName === name &&
    ddlSchemaOfCallSchema(call.schemaName) === ddlSchemaName
  );
}

function leftViews(
  input: ViewPlanningInput,
  differences: readonly ViewDifference[],
): readonly ViewInTheWay[] {
  return differences.flatMap(({ ddlSchemaName, name, issues }) => {
    const [issue] = issues;
    if (issue === undefined || issueOutcome(issue) !== 'not-expected') return [];
    const { actual } = issue;
    if (actual === undefined || !SqlViewIR.is(actual) || actual.occupiedBy !== undefined) return [];
    const view = declaredViewAt(input.fromContract, input.originSchemaName(ddlSchemaName), name);
    return view === undefined ? [] : [{ view, ddlSchemaName }];
  });
}

function removedViewWarning(input: ViewPlanningInput, view: RemovedView): SqlPlannerConflict {
  const { sqlName, ddlSchemaName } = view;
  const schemaStays = entriesInSchema(input.contract, ddlSchemaName).length === 0;
  return {
    kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
    summary: `View ${sqlName} is no longer in the contract, and this plan leaves it in the database${schemaStays ? ', with its schema' : ''}.`,
    why: `Prisma never drops a view. To drop it, run ${dropViewsText([view])} yourself. If this plan drops or changes a table, a column or an enum type that the view uses, the view has to be dropped before that: for a migration, in a \`rawSql\` step before the change.`,
    location: viewLocation(view),
  };
}

/** A warning for each schema that stays only because of an `observed` view, whose removal has no warning of its own. */
function keptSchemaWarnings(
  input: ViewPlanningInput,
  removed: readonly RemovedView[],
): readonly SqlPlannerConflict[] {
  return input.schemasKeptForViews
    .filter(
      (schemaName) =>
        !removed.some((view) => view.control === 'external' && view.ddlSchemaName === schemaName),
    )
    .map((schemaName) => ({
      kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
      summary: `Schema ${quoteIdentifier(schemaName)} is no longer in the contract, and this plan leaves it in the database.`,
      why: 'A view is in it, and Prisma never drops a view.',
      location: { namespaceId: schemaName },
    }));
}

/** The refusal names the view as the database has it, because nothing is renamed yet. */
function viewInTheWayOfTable({ view }: ViewInTheWay): SqlPlannerConflict {
  return {
    kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
    summary: `A table cannot have the name of view ${view.sqlName} yet: the contract declared that view before, and the database has it.`,
    why: `Prisma never drops a view. Drop it with ${dropViewsText([view])}; then run this command again.`,
    location: { namespaceId: view.namespaceId, entityKind: 'table', entityName: view.name },
  };
}
