import { type Contract, governingControlPolicy } from '@internal/contract/types';
import {
  type DeclaredView,
  type PlannedViews,
  planViews,
  type ViewStepReason,
} from '@internal/family-sql/control';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import type { SqlStorage, StorageTable, StorageView } from '@internal/sql-contract/types';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { quoteIdentifier } from '../sql-utils';
import {
  CreateTableCall,
  DropColumnCall,
  DropTableCall,
  DropTableForViewCall,
  type MysqlOpFactoryCall,
  RawSqlCall,
  ViewSqlCall,
} from './op-factory-call';
import { viewReadableOp } from './operations';
import { MYSQL_VIEW_TEXTS, viewStepComment } from './view-advice';

interface Named<Entity> {
  readonly namespaceId: string;
  readonly entity: Entity;
}

function entityNamed<Entity>(
  contract: Contract<SqlStorage> | null,
  name: string,
  entitiesOf: (
    entries: SqlStorage['namespaces'][string]['entries'],
  ) => Readonly<Record<string, Entity>> | undefined,
): Named<Entity> | undefined {
  for (const [namespaceId, { entries }] of Object.entries(contract?.storage.namespaces ?? {})) {
    const entities = entitiesOf(entries) ?? {};
    const entity = Object.hasOwn(entities, name) ? entities[name] : undefined;
    if (entity !== undefined) return { namespaceId, entity };
  }
  return undefined;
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
        name,
        control: declared.entity.control,
        sqlName: quoteIdentifier(name),
      };
}

function tableNamed(contract: Contract<SqlStorage> | null, name: string) {
  return entityNamed<StorageTable>(contract, name, ({ table }) => table);
}

/** Whether a contract declares a table that Prisma manages under a name. */
export function declaresManagedTableNamed(
  contract: Contract<SqlStorage> | null,
  name: string,
): boolean {
  const declared = tableNamed(contract, name);
  return (
    declared !== undefined &&
    governingControlPolicy(
      { explicitNodeControlPolicy: declared.entity.control },
      contract?.defaultControlPolicy,
    ) === 'managed'
  );
}

export interface PlannedMysqlViews extends PlannedViews<ViewSqlCall> {
  /** The planned calls, where the drop of a table whose name a view takes knows about the view. */
  readonly calls: readonly (MysqlOpFactoryCall | DropTableForViewCall)[];
  /** The checks of the views that left the contract, which come last. */
  readonly checks: readonly RawSqlCall[];
}

/** What a plan does about the views of a contract. MySQL has one schema for each connection, so a view's place is its name. */
export function planMysqlViews(input: {
  readonly contract: Contract<SqlStorage>;
  readonly fromContract: Contract<SqlStorage> | null;
  /** The start tree. */
  readonly schema: SqlSchemaIR;
  readonly viewIssues: readonly SchemaDiffIssue[];
  /** The end tree. */
  readonly expected: SqlSchemaIR;
  /** The tree the origin contract describes. */
  readonly originTree: () => SqlSchemaIR;
  /** The calls planned for everything but views. */
  readonly calls: readonly MysqlOpFactoryCall[];
  readonly targetId: string;
}): PlannedMysqlViews {
  const { contract, fromContract, schema, expected, calls, targetId } = input;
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
      return Object.hasOwn(views, name) ? views[name] : undefined;
    },
    hasOtherChanges: calls.length > 0,
    databaseHasTables: Object.keys(schema.tables).length > 0,
    placeOf: ([, name]) => (name === undefined ? undefined : { schema: '', name }),
    originPlace: (place) => place,
    declaredView: (declaring, { name }) => declaredViewNamed(declaring, name),
    declaresTable: (declaring, { name }) => tableNamed(declaring, name) !== undefined,
    originDeclaresManagedTable: ({ name }) => declaresManagedTableNamed(fromContract, name),
    givesTableName: ({ name }) =>
      calls.some((call) => call instanceof CreateTableCall && call.tableName === name),
    dropsTable: ({ name }) =>
      calls.some((call) => call instanceof DropTableCall && call.tableName === name),
    step: (view, reason) => viewStep(view, reason, targetId),
    staysWith: ({ name }) => sameNameOnSomeServers(expected, name),
    texts: MYSQL_VIEW_TEXTS,
  });
  const breaksViews = calls.some(
    (call) => call instanceof DropTableCall || call instanceof DropColumnCall,
  );
  return {
    ...planned,
    calls: calls.map((call) =>
      call instanceof DropTableCall && takesNameOf(expected, call.tableName)
        ? new DropTableForViewCall(call.tableName, targetId)
        : call,
    ),
    checks: breaksViews
      ? planned.removed.map(({ view }) => new RawSqlCall(viewReadableOp(view.name, targetId)))
      : [],
  };
}

const sameButForCase = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** Whether a view of the end tree has a table's name, on a server that ignores letter case too. */
function takesNameOf({ views = {} }: SqlSchemaIR, table: string): boolean {
  return Object.keys(views).some((view) => sameButForCase(view, table));
}

/** A server that ignores letter case takes two names that differ only in it for one, which a plan, that doesn't know the server, takes for two. */
function sameNameOnSomeServers({ views = {}, tables }: SqlSchemaIR, name: string): string {
  const same = (names: Readonly<Record<string, unknown>>) =>
    Object.keys(names).find((other) => other !== name && sameButForCase(other, name));
  const [view, table] = [same(views), same(tables)];
  const where =
    '. Where the server ignores letter case in names (lower_case_table_names is not 0), ';
  if (view !== undefined) {
    return `${where}it is the same view as ${quoteIdentifier(view)}, so don't drop it there`;
  }
  return table === undefined
    ? ''
    : `${where}it has the name of table ${quoteIdentifier(table)}, so drop it there before this plan runs`;
}

function viewStep(view: DeclaredView, reason: ViewStepReason, targetId: string): ViewSqlCall {
  return new ViewSqlCall({
    viewName: view.name,
    change:
      reason.kind === 'becomesTable' ? 'drop' : reason.kind === 'changed' ? 'replace' : 'create',
    comment: viewStepComment(view.sqlName, reason),
    targetId,
  });
}
