import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqlPlannerConflict } from '@internal/family-sql/control';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import { diffSchemas, issueOutcome } from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { SqlViewColumnIR, SqlViewIR } from '@internal/sql-schema-ir/types';
import { ownEntry } from '../own-entry';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { SqlSchemaDiffNode } from '../schema-ir/schema-node-kinds';
import { sqlNameOf } from './bound-schema';
import {
  type DeclaredView,
  declaredViewAt,
  declaresTableAt,
  entriesInSchema,
} from './declared-view';
import { DropTableCall, type PostgresOpFactoryCall, ViewSqlCall } from './op-factory-call';
import { ddlSchemaOfCallSchema } from './resolve-ddl-schema';
import {
  dropViewText,
  EMPTY_DATABASE_ADVICE,
  ONLY_VIEWS_DIFFER_ADVICE,
  pendingChangesAdvice,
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
  /** The steps left for the user's SQL, which come after every other call. */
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
  /** The calls planned for everything but views. */
  readonly calls: readonly PostgresOpFactoryCall[];
  /** The name a live schema had before the plan's renames. */
  readonly originSchemaName: (ddlSchemaName: string) => string;
}

/**
 * What a plan does about the views a contract declares, which it never creates, changes or drops. Planned from a contract, as `migration plan` does, each new or changed view gets a step for the user's SQL. Planned from a database, as `db init` and `db update` do, a view that is missing or differs refuses the plan, because the check after the change would fail anyway. An `observed` view gets no step, and warns instead of refusing.
 */
export function planViews(input: ViewPlanningInput): PlannedViews {
  const differences = viewDifferences(input.viewIssues);
  const removed = removedViews(input, differences);
  const declared = differences.flatMap((difference) => {
    const view = declaredViewAt(input.contract, difference.ddlSchemaName, difference.name);
    return view === undefined ? [] : [{ view, difference }];
  });
  if (input.schema.derivedFrom === 'contract') {
    return {
      steps: declared
        .filter(({ view }) => view.control !== 'observed')
        .map(({ view, difference }) => stepFor(input, view, difference)),
      conflicts: [],
      warnings: removed.map((view) => removedViewWarning(input, view)),
    };
  }
  const differing = declared.flatMap(({ view, difference }) => {
    const issues = difference.issues.filter((issue) => issueOutcome(issue) !== 'not-expected');
    return issues.length === 0 ? [] : [{ view, ddlSchemaName: difference.ddlSchemaName, issues }];
  });
  const refused = differing.filter(({ view }) => view.control !== 'observed');
  const inTheWay = removed.filter(({ takenByTable }) => takenByTable);
  return {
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
      ...removed
        .filter(({ takenByTable }) => !takenByTable)
        .map((view) => removedViewWarning(input, view)),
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

function stepFor(
  input: ViewPlanningInput,
  view: DeclaredView,
  { ddlSchemaName, name, issues }: ViewDifference,
): ViewSqlCall {
  const isNew = issues.some(
    (issue) => issue.path.length === 3 && issueOutcome(issue) === 'not-found',
  );
  const replacesTable = declaresTableAt(
    input.fromContract,
    input.originSchemaName(ddlSchemaName),
    name,
  );
  const comment = viewStepComment({
    sqlName: view.sqlName,
    change: !isNew
      ? { kind: 'changed', differences: issues.map(declarationChange) }
      : replacesTable
        ? { kind: 'replacesTable', tableDropped: dropsTable(input.calls, ddlSchemaName, name) }
        : { kind: 'new' },
  });
  return new ViewSqlCall({
    schemaName: view.schemaName,
    viewName: name,
    change: isNew ? 'create' : 'replace',
    comment,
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

function differenceSummary(view: DeclaredView, issues: readonly ViewIssue[]): string {
  const texts = issues.flatMap(({ explanation }) =>
    explanation === undefined ? [] : [explanation.text],
  );
  return [`View ${view.sqlName} doesn't match the contract.`, ...texts].join(' ');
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
    return before === undefined || after === undefined || diffSchemas(after, before).length > 0;
  });
}

function viewIn(
  tree: PostgresDatabaseSchemaNode,
  ddlSchemaName: string,
  name: string,
): SqlViewIR | undefined {
  return ownEntry(ownEntry(tree.namespaces, ddlSchemaName)?.views, name);
}

interface RemovedView extends DeclaredView {
  readonly ddlSchemaName: string;
  /** Whether the contract now declares a table under the view's name. */
  readonly takenByTable: boolean;
}

/** The views of the start tree that the origin contract declares and the destination doesn't. A database also holds views that only an extension declares, which are not this plan's to mention, nor is an `observed` view, whose owner is someone else, unless a table takes its name. */
function removedViews(
  input: ViewPlanningInput,
  differences: readonly ViewDifference[],
): readonly RemovedView[] {
  return differences.flatMap(({ ddlSchemaName, name, issues }) => {
    const [issue] = issues;
    if (issue === undefined || issueOutcome(issue) !== 'not-expected') return [];
    const { actual } = issue;
    if (actual === undefined || !SqlViewIR.is(actual) || actual.occupiedBy !== undefined) return [];
    const view = declaredViewAt(input.fromContract, input.originSchemaName(ddlSchemaName), name);
    if (view === undefined) return [];
    const takenByTable = declaresTableAt(input.contract, ddlSchemaName, name);
    return view.control === 'observed' && !takenByTable
      ? []
      : [
          {
            ...view,
            sqlName: sqlNameOf(
              view.schemaName === UNBOUND_NAMESPACE_ID ? view.schemaName : ddlSchemaName,
              name,
            ),
            ddlSchemaName,
            takenByTable,
          },
        ];
  });
}

function removedViewWarning(input: ViewPlanningInput, view: RemovedView): SqlPlannerConflict {
  const { sqlName, ddlSchemaName, takenByTable } = view;
  const base = {
    kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
    location: viewLocation(view),
  } as const;
  if (takenByTable) {
    return {
      ...base,
      summary: `View ${sqlName} becomes a table, and this plan doesn't drop the view.`,
      why: `Prisma never drops a view, and the table can't be created while the view has its name. In the migration's migration.ts, add a \`rawSql\` step before the one that creates the table, with the SQL ${dropViewText(sqlName)}.`,
    };
  }
  const schemaStays = entriesInSchema(input.contract, ddlSchemaName).length === 0;
  return {
    ...base,
    summary: `View ${sqlName} is no longer in the contract, and this plan leaves it in the database${schemaStays ? ', with its schema' : ''}.`,
    why: `Prisma never drops a view. To drop it, run \`DROP VIEW ${sqlName}\` yourself, or add that SQL to the migration as a \`rawSql\` step. For a materialized view, write DROP MATERIALIZED VIEW.`,
  };
}

function viewInTheWayOfTable(view: RemovedView): SqlPlannerConflict {
  return {
    kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
    summary: `Table ${view.sqlName} cannot be created: the database has a view of that name, which the contract declared before.`,
    why: `Prisma never drops a view. Drop it with ${dropViewText(view.sqlName)}; then run this command again.`,
    location: { namespaceId: view.namespaceId, entityKind: 'table', entityName: view.name },
  };
}
