import type { Contract } from '@internal/contract/types';
import {
  type PlannedViews,
  planViews,
  type RemovedView,
  type SqlPlannerConflict,
} from '@internal/family-sql/control';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { ownEntry } from '../own-entry';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { SqlSchemaDiffNode } from '../schema-ir/schema-node-kinds';
import { quoteIdentifier } from '../sql-utils';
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
import { POSTGRES_VIEW_TEXTS, type ViewStepReason, viewStepComment } from './view-advice';

export interface PostgresViewPlanningInput {
  readonly contract: Contract<SqlStorage>;
  readonly fromContract: Contract<SqlStorage> | null;
  /** The start tree, after the renames of the plan. */
  readonly schema: PostgresDatabaseSchemaNode;
  readonly viewIssues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[];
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

export function planPostgresViews(input: PostgresViewPlanningInput): PlannedViews<ViewSqlCall> {
  const { contract, fromContract, schema, expected, calls } = input;
  let origin: PostgresDatabaseSchemaNode | undefined;
  const planned = planViews<DeclaredView, ViewSqlCall>({
    contract,
    fromContract,
    startsFromContract: schema.derivedFrom === 'contract',
    viewIssues: input.viewIssues,
    expected: Object.values(expected.namespaces).flatMap(({ schemaName, views }) =>
      Object.entries(views ?? {}).map(([name, view]) => ({
        place: { schema: schemaName, name },
        view,
      })),
    ),
    originView: (place) => {
      origin ??= input.originTree();
      return ownEntry(ownEntry(origin.namespaces, place.schema)?.views, place.name);
    },
    hasOtherChanges: calls.length > 0,
    databaseHasTables: Object.values(schema.namespaces).some(
      ({ tables }) => Object.keys(tables).length > 0,
    ),
    placeOf: ([, schemaName, name]) =>
      schemaName === undefined || name === undefined ? undefined : { schema: schemaName, name },
    originPlace: (place) => ({ ...place, schema: input.originSchemaName(place.schema) }),
    declaredView: (declaring, place) => declaredViewAt(declaring, place.schema, place.name),
    declaresTable: (declaring, place) => declaresTableAt(declaring, place.schema, place.name),
    originDeclaresManagedTable: (place) =>
      declaresManagedTableAt(fromContract, place.schema, place.name),
    givesTableName: (place) => calls.some((call) => givesTableName(call, place.schema, place.name)),
    dropsTable: (place) =>
      calls.some(
        (call) =>
          call instanceof DropTableCall &&
          call.tableName === place.name &&
          ddlSchemaOfCallSchema(call.schemaName) === place.schema,
      ),
    steps: {
      forNewView: (view) => viewStep(view, 'create', { kind: 'new' }),
      forViewInPlaceOfTable: (view, tableDropped) =>
        viewStep(view, 'create', { kind: 'replacesTable', tableDropped }),
      forChangedView: (view, differences) =>
        viewStep(view, 'replace', { kind: 'changed', differences }),
      forViewThatBecomesTable: (view) => viewStep(view, 'drop', { kind: 'becomesTable' }),
    },
    staysWith: (place) =>
      entriesInSchema(contract, place.schema).length === 0 ? ', with its schema' : '',
    texts: POSTGRES_VIEW_TEXTS,
  });
  const { removed, warnings } = planned;
  const aboutRemoved = removed.filter(({ view }) => view.control === 'external').length;
  return {
    ...planned,
    warnings: [
      ...warnings.slice(0, aboutRemoved),
      ...keptSchemaWarnings(input.schemasKeptForViews, removed),
      ...warnings.slice(aboutRemoved),
    ],
  };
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

/** A warning for each schema that stays only because of an `observed` view, whose removal has no warning of its own. */
function keptSchemaWarnings(
  schemasKeptForViews: readonly string[],
  removed: readonly RemovedView[],
): readonly SqlPlannerConflict[] {
  return schemasKeptForViews
    .filter(
      (schemaName) =>
        !removed.some(
          ({ view, place }) => view.control === 'external' && place.schema === schemaName,
        ),
    )
    .map((schemaName) => ({
      kind: 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
      summary: `Schema ${quoteIdentifier(schemaName)} is no longer in the contract, and this plan leaves it in the database.`,
      why: 'A view is in it, and Prisma never drops a view.',
      location: { namespaceId: schemaName },
    }));
}

function viewStep(
  view: DeclaredView,
  change: 'create' | 'replace' | 'drop',
  reason: ViewStepReason,
): ViewSqlCall {
  return new ViewSqlCall({
    schemaName: view.schemaName,
    viewName: view.name,
    change,
    comment: viewStepComment(view.sqlName, reason),
  });
}
