import {
  asNamespaceId,
  type Contract,
  type ContractModelBase,
  type ContractWithDomain,
} from '@internal/contract/types';
import type { CodecRef } from '@internal/framework-components/codec';
import {
  type ModelCoordinate,
  modelStatementText,
  type ResolvedMigrationStatement,
  type ResolvedModelRenameStatement,
  type ResolvedVariantConvertStatement,
} from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { notOk, ok, type Result } from '@internal/utils/result';
import { buildColumnCodecRef } from './contract-to-schema-ir';
import { isSqlModelStorage, sameModel, tableControlPolicy } from './model-storage';
import type { SchemaTables } from './schema-tables';
import type { SqlPlannerConflict } from './types';

/**
 * One variant's rewrite of the rows of its base table: the discriminator value `from` becomes `to`,
 * or, when `to` is absent, the rows that hold `from` are deleted. The base table and its
 * discriminator column are named as the destination contract names them.
 */
export interface VariantRowRewrite {
  /** The variant, as the origin contract names it. */
  readonly model: ModelCoordinate;
  readonly namespaceId: string;
  readonly table: string;
  readonly column: string;
  /** The discriminator column's codec, which writes `from` and `to` as the database stores them. */
  readonly codecRef: CodecRef;
  readonly from: string;
  readonly to: string | undefined;
  /** Whether the destination contract has no such variant, so the plan also drops its columns or table. */
  readonly removed: boolean;
  /** The variant's own table in the destination when its foreign key to the base table cascades, so that deleting base rows deletes its rows too; undefined when the variant shares the base table or its foreign key does not cascade. */
  readonly cascadingTable: CascadingTable | undefined;
  /** The rename or convert statement the rewrite carries out, if any. */
  readonly statement: ResolvedModelRenameStatement | ResolvedVariantConvertStatement | undefined;
}

/** A variant's own table and the foreign key that ties each of its rows to a row of the base table, with `onDelete: 'cascade'`. */
export interface CascadingTable {
  readonly namespaceId: string;
  readonly table: string;
  /** The columns of the variant's table the foreign key reads. */
  readonly columns: readonly string[];
  /** The columns of the base table those columns reference. */
  readonly references: readonly string[];
}

interface BaseColumn {
  readonly namespaceId: string;
  readonly table: string;
  readonly column: string;
  readonly codecRef: CodecRef;
}

function modelAt(
  contract: ContractWithDomain,
  coordinate: ModelCoordinate,
): ContractModelBase | undefined {
  const namespaces = contract.domain.namespaces;
  const namespace = Object.hasOwn(namespaces, coordinate.namespaceId)
    ? namespaces[coordinate.namespaceId]
    : undefined;
  return namespace !== undefined && Object.hasOwn(namespace.models, coordinate.model)
    ? namespace.models[coordinate.model]
    : undefined;
}

function baseOf(
  contract: ContractWithDomain,
  variant: ModelCoordinate,
): ModelCoordinate | undefined {
  const base = modelAt(contract, variant)?.base;
  return base === undefined
    ? undefined
    : { namespaceId: asNamespaceId(base.namespace), model: base.model };
}

function variantValue(contract: ContractWithDomain, variant: ModelCoordinate): string | undefined {
  const base = baseOf(contract, variant);
  if (base === undefined) return undefined;
  return Object.entries(modelAt(contract, base)?.variants ?? {}).find(
    ([, reference]) =>
      reference.namespace === variant.namespaceId && reference.model === variant.model,
  )?.[0];
}

/** The discriminator column of `base` in the destination, when a managed table of the working schema has it. */
function discriminatorColumn(
  contract: Contract<SqlStorage>,
  base: ModelCoordinate,
  tables: SchemaTables,
): BaseColumn | undefined {
  const model = modelAt(contract, base);
  const discriminator = model?.discriminator;
  if (model === undefined || discriminator === undefined || !isSqlModelStorage(model.storage)) {
    return undefined;
  }
  const { namespaceId, table } = model.storage;
  const column = model.storage.fields[discriminator.field]?.column;
  if (column === undefined || !tables.hasColumn(namespaceId, table, column)) return undefined;
  if (tableControlPolicy(contract, { namespaceId, table }) !== 'managed') return undefined;
  const stored = contract.storage.namespaces[namespaceId]?.entries.table?.[table]?.columns[column];
  if (stored === undefined) return undefined;
  return { namespaceId, table, column, codecRef: buildColumnCodecRef(stored, undefined) };
}

/** The destination variant's own table, when it has one whose foreign key to the base table cascades. */
function cascadingTableOf(
  contract: Contract<SqlStorage>,
  variant: ModelCoordinate,
  base: BaseColumn,
): CascadingTable | undefined {
  const model = modelAt(contract, variant);
  if (model === undefined || !isSqlModelStorage(model.storage)) return undefined;
  const { namespaceId, table } = model.storage;
  if (namespaceId === base.namespaceId && table === base.table) return undefined;
  const foreignKey = contract.storage.namespaces[namespaceId]?.entries.table?.[
    table
  ]?.foreignKeys.find(
    ({ target, onDelete }) =>
      onDelete === 'cascade' &&
      target.namespaceId === base.namespaceId &&
      target.tableName === base.table,
  );
  return foreignKey === undefined
    ? undefined
    : {
        namespaceId,
        table,
        columns: foreignKey.source.columns,
        references: foreignKey.target.columns,
      };
}

function originVariants(contract: ContractWithDomain): readonly ModelCoordinate[] {
  return Object.entries(contract.domain.namespaces).flatMap(([namespaceId, namespace]) =>
    Object.entries(namespace.models).flatMap(([model, definition]) =>
      definition.base === undefined ? [] : [{ namespaceId: asNamespaceId(namespaceId), model }],
    ),
  );
}

/** Where a model of the origin is in the destination, after the plan's namespace and model renames. */
function destinationOf(
  model: ModelCoordinate,
  statements: readonly ResolvedMigrationStatement[],
): {
  readonly coordinate: ModelCoordinate;
  readonly rename: ResolvedModelRenameStatement | undefined;
} {
  const rename = statements.find(
    (statement): statement is ResolvedModelRenameStatement =>
      statement.kind === 'rename' &&
      statement.entity === 'model' &&
      sameModel(statement.from, model),
  );
  if (rename !== undefined) return { coordinate: rename.to, rename };
  const namespace = statements.find(
    (statement) =>
      statement.kind === 'rename' &&
      statement.entity === 'namespace' &&
      statement.from === model.namespaceId,
  );
  return {
    coordinate:
      namespace?.kind === 'rename' && namespace.entity === 'namespace'
        ? { ...model, namespaceId: namespace.to }
        : model,
    rename: undefined,
  };
}

function rewriteOf(
  model: ModelCoordinate,
  input: {
    readonly statements: readonly ResolvedMigrationStatement[];
    readonly fromContract: Contract<SqlStorage>;
    readonly contract: Contract<SqlStorage>;
    readonly tables: SchemaTables;
  },
): VariantRowRewrite | undefined {
  const from = variantValue(input.fromContract, model);
  const originBase = baseOf(input.fromContract, model);
  if (from === undefined || originBase === undefined) return undefined;
  const destination = destinationOf(model, input.statements);
  const to = variantValue(input.contract, destination.coordinate);
  const removed = modelAt(input.contract, destination.coordinate) === undefined;
  if (to === from || (to === undefined && !removed)) return undefined;
  const base =
    baseOf(input.contract, destination.coordinate) ??
    destinationOf(originBase, input.statements).coordinate;
  const column = discriminatorColumn(input.contract, base, input.tables);
  if (column === undefined) return undefined;
  const convert = input.statements.find(
    (statement): statement is ResolvedVariantConvertStatement =>
      statement.kind === 'convert' &&
      statement.entity === 'model' &&
      sameModel(statement.model, destination.coordinate),
  );
  const statement = to === undefined ? undefined : (destination.rename ?? convert);
  return {
    model,
    ...column,
    from,
    to: statement === undefined ? undefined : to,
    removed,
    cascadingTable: cascadingTableOf(input.contract, destination.coordinate, column),
    statement,
  };
}

/** Where the origin keeps a variant's rows in its base table: the table, the discriminator column and the variant's value. */
function originBaseRows(
  contract: ContractWithDomain,
  variant: ModelCoordinate,
): { readonly table: string; readonly column: string; readonly value: string } | undefined {
  const base = baseOf(contract, variant);
  const model = base === undefined ? undefined : modelAt(contract, base);
  const value = variantValue(contract, variant);
  if (
    model?.discriminator === undefined ||
    value === undefined ||
    !isSqlModelStorage(model.storage)
  ) {
    return undefined;
  }
  const column = model.storage.fields[model.discriminator.field]?.column;
  return column === undefined ? undefined : { table: model.storage.table, column, value };
}

/**
 * The refusal of a rename of an origin variant to a model the destination has that is not a
 * variant: the rename would leave the variant's rows in its base table, with a discriminator value
 * no variant then has.
 */
function renamedOutOfBaseRefusal(input: {
  readonly statements: readonly ResolvedMigrationStatement[];
  readonly fromContract: Contract<SqlStorage>;
  readonly contract: Contract<SqlStorage>;
}): SqlPlannerConflict | undefined {
  for (const variant of originVariants(input.fromContract)) {
    const { coordinate, rename } = destinationOf(variant, input.statements);
    if (rename === undefined) continue;
    const renamed = modelAt(input.contract, coordinate);
    const rows = originBaseRows(input.fromContract, variant);
    if (renamed === undefined || renamed.base !== undefined || rows === undefined) continue;
    const from = modelStatementText(input.fromContract, variant);
    const to = modelStatementText(input.contract, coordinate);
    const table = isSqlModelStorage(renamed.storage) ? renamed.storage : undefined;
    const taken =
      table !== undefined &&
      input.fromContract.storage.namespaces[table.namespaceId]?.entries.table?.[table.table] !==
        undefined;
    const copy = `copy the data of "${from}" into it in a dataTransform of that plan's migration.ts. Then remove "${from}" with --delete ${from}.`;
    const route = taken
      ? `make the change in three plans with migration plan. First add "${to}" in a table that no model uses, and ${copy} Then give "${to}" table "${table.table}" again with @@map, which is planned as a rename of its table.`
      : `make the change in two plans with migration plan. First add "${to}", and ${copy}`;
    return {
      kind: 'statementRefused',
      summary: `Cannot rename variant "${from}" to "${to}": "${to}" is not a variant, and the rows of "${from}" in its base table "${rows.table}" would keep value "${rows.value}" in column "${rows.column}", which no variant then has`,
      why: `A rename keeps the rows where they are, and a model that is not a variant has no rows in "${rows.table}". To let the data of "${from}" go, pass --delete ${from} instead. To keep it, ${route}`,
      refusedStatement: rename,
    };
  }
  return undefined;
}

function chainRefusal(
  rewrite: VariantRowRewrite,
  other: VariantRowRewrite,
  contract: ContractWithDomain,
): SqlPlannerConflict {
  return {
    kind: 'unsupportedOperation',
    summary: `Cannot rewrite discriminator value "${rewrite.from}" of variant "${modelStatementText(contract, rewrite.model)}" to "${rewrite.to}": variant "${modelStatementText(contract, other.model)}" moves from that value in the same column`,
    why: `Column "${rewrite.column}" of "${rewrite.table}" would hold one value for rows of two variants while the plan rewrites them. Change one discriminator value in this migration and the other in a later one.`,
  };
}

/**
 * The row rewrites a plan makes for the variants of the origin whose discriminator value the
 * destination changes or drops. A rename or convert statement rewrites a changed value in the base
 * table's discriminator column; a changed value with no statement, and a variant the destination no
 * longer has, delete the rows that hold the old value, which the plan asks about. Deletions come
 * first, so a value freed by a deleted variant can be taken by another. A rewrite whose new value
 * another variant still moves from is refused, and so is a rename of a variant to a model that is
 * not a variant. With no origin contract, nothing is known to have changed.
 */
export function planVariantRowRewrites(input: {
  readonly statements: readonly ResolvedMigrationStatement[];
  readonly fromContract: Contract<SqlStorage> | null;
  readonly contract: Contract<SqlStorage>;
  readonly tables: SchemaTables;
}): Result<readonly VariantRowRewrite[], SqlPlannerConflict> {
  const { fromContract } = input;
  if (fromContract === null) return ok([]);
  const refusal = renamedOutOfBaseRefusal({ ...input, fromContract });
  if (refusal !== undefined) return notOk(refusal);
  const rewrites = originVariants(fromContract).flatMap((model) => {
    const rewrite = rewriteOf(model, { ...input, fromContract });
    return rewrite === undefined ? [] : [rewrite];
  });
  const sameColumn = (left: VariantRowRewrite, right: VariantRowRewrite) =>
    left.namespaceId === right.namespaceId &&
    left.table === right.table &&
    left.column === right.column;
  for (const rewrite of rewrites) {
    if (rewrite.to === undefined) continue;
    const other = rewrites.find(
      (candidate) =>
        candidate !== rewrite &&
        candidate.to !== undefined &&
        sameColumn(candidate, rewrite) &&
        candidate.from === rewrite.to,
    );
    if (other !== undefined) return notOk(chainRefusal(rewrite, other, fromContract));
  }
  return ok([
    ...rewrites.filter(({ to }) => to === undefined),
    ...rewrites.filter(({ to }) => to !== undefined),
  ]);
}
