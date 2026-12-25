import { type Contract, governingControlPolicy } from '@internal/contract/types';
import {
  type DeclaredView,
  type PlannedViews,
  planViews,
  type ViewStepReason,
} from '@internal/family-sql/control';
import type { OpFactoryCall, SchemaDiffIssue } from '@internal/framework-components/control';
import type { SqlStorage, StorageTable, StorageView } from '@internal/sql-contract/types';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { escapeLiteral, quoteIdentifier } from '../sql-utils';
import { sqliteIdentifiersCollide } from './identifier-case';
import {
  CreateTableCall,
  DropTableCall,
  RawSqlCall,
  RenameTableCall,
  ViewSqlCall,
} from './op-factory-call';
import { REMOVED_VIEW_NOTE, SQLITE_VIEW_TEXTS, viewStepComment } from './view-advice';

interface Named<Entity> {
  readonly namespaceId: string;
  readonly name: string;
  readonly entity: Entity;
}

/** The entity a contract declares under a name, as SQLite compares names. */
function entityNamed<Entity>(
  contract: Contract<SqlStorage> | null,
  name: string,
  entitiesOf: (
    entries: SqlStorage['namespaces'][string]['entries'],
  ) => Readonly<Record<string, Entity>> | undefined,
): Named<Entity> | undefined {
  return Object.entries(contract?.storage.namespaces ?? {})
    .flatMap(([namespaceId, { entries }]) =>
      Object.entries(entitiesOf(entries) ?? {}).map(([declared, entity]) => ({
        namespaceId,
        name: declared,
        entity,
      })),
    )
    .find((declared) => sqliteIdentifiersCollide(declared.name, name));
}

/** The view a contract declares under a name. */
export function declaredViewNamed(
  contract: Contract<SqlStorage> | null,
  name: string,
): DeclaredView | undefined {
  const declared = entityNamed<StorageView>(contract, name, ({ view }) => view);
  return declared === undefined
    ? undefined
    : {
        namespaceId: declared.namespaceId,
        name: declared.name,
        control: declared.entity.control,
        sqlName: quoteIdentifier(declared.name),
      };
}

/** Whether a contract declares a table that Prisma manages under a name. */
export function declaresManagedTableNamed(
  contract: Contract<SqlStorage> | null,
  name: string,
): boolean {
  const declared = entityNamed<StorageTable>(contract, name, ({ table }) => table);
  return (
    declared !== undefined &&
    governingControlPolicy(
      { explicitNodeControlPolicy: declared.entity.control },
      contract?.defaultControlPolicy,
    ) === 'managed'
  );
}

/** What a plan does about the views of a contract. SQLite has one schema, so a view's place is its name. */
export function planSqliteViews(input: {
  readonly contract: Contract<SqlStorage>;
  readonly fromContract: Contract<SqlStorage> | null;
  /** The start tree, after the renames of the plan. */
  readonly schema: SqlSchemaIR;
  readonly viewIssues: readonly SchemaDiffIssue[];
  /** The end tree. */
  readonly expected: SqlSchemaIR;
  /** The tree the origin contract describes. */
  readonly originTree: () => SqlSchemaIR;
  /** The calls planned for everything but views. */
  readonly calls: readonly OpFactoryCall[];
}): PlannedViews<ViewSqlCall> & { readonly checks: readonly RawSqlCall[] } {
  const { contract, fromContract, schema, expected, calls } = input;
  const planned = planViews<DeclaredView, ViewSqlCall>({
    contract,
    fromContract,
    startsFromContract: schema.derivedFrom === 'contract',
    viewIssues: input.viewIssues,
    expected: Object.entries(expected.views ?? {}).map(([name, view]) => ({
      place: { schema: '', name },
      view,
    })),
    originView: ({ name }) => {
      const { views = {} } = input.originTree();
      return Object.values(views).find((view) => sqliteIdentifiersCollide(view.name, name));
    },
    hasOtherChanges: calls.length > 0,
    databaseHasTables: Object.keys(schema.tables).length > 0,
    placeOf: ([, name]) => (name === undefined ? undefined : { schema: '', name }),
    originPlace: (place) => place,
    declaredView: (declaring, { name }) => declaredViewNamed(declaring, name),
    declaresTable: (declaring, { name }) =>
      entityNamed<StorageTable>(declaring, name, ({ table }) => table) !== undefined,
    originDeclaresManagedTable: ({ name }) => declaresManagedTableNamed(fromContract, name),
    givesTableName: ({ name }) =>
      calls.some(
        (call) =>
          (call instanceof CreateTableCall || call instanceof RenameTableCall) &&
          sqliteIdentifiersCollide(call.tableName, name),
      ),
    dropsTable: ({ name }) =>
      calls.some(
        (call) => call instanceof DropTableCall && sqliteIdentifiersCollide(call.tableName, name),
      ),
    step: viewStep,
    removedViewNote: () => REMOVED_VIEW_NOTE,
    texts: SQLITE_VIEW_TEXTS,
  });
  const dropsTables = calls.some((call) => call instanceof DropTableCall);
  return {
    ...planned,
    checks: dropsTables ? planned.removed.map(({ view }) => readsRemovedView(view)) : [],
  };
}

/** A step that fails when a view that left the contract can't be read any more. PostgreSQL refuses to drop a table under a view, and SQLite leaves the view to fail when somebody reads it. The runner can't tell, because the contract it brings the database to no longer declares the view. A view that is gone reports no columns, and passes. */
function readsRemovedView({ name, sqlName }: DeclaredView): RawSqlCall {
  return new RawSqlCall({
    id: `view.${sqlName}.read`,
    label: `Read view ${sqlName}, which left the contract`,
    operationClass: 'additive',
    target: { id: 'sqlite' },
    precheck: [],
    execute: [
      {
        description: `read the columns of view ${sqlName}. If this fails, the view reads a table that this plan drops: drop the view first, in a \`rawSql\` step of the migration or, for \`db update\`, yourself`,
        sql: `SELECT count(*) FROM pragma_table_info('${escapeLiteral(name)}')`,
      },
    ],
    postcheck: [],
  });
}

function changeOf(reason: ViewStepReason): 'create' | 'replace' | 'drop' {
  switch (reason.kind) {
    case 'new':
    case 'replacesTable':
      return 'create';
    case 'changed':
      return 'replace';
    case 'becomesTable':
      return 'drop';
    default: {
      const later: FutureCase = reason.kind;
      throw new InvariantError(`The step of a view has the reason "${later}".`);
    }
  }
}

function viewStep(view: DeclaredView, reason: ViewStepReason): ViewSqlCall {
  return new ViewSqlCall({
    viewName: view.name,
    change: changeOf(reason),
    comment: viewStepComment(view.sqlName, reason),
  });
}
