import type { Contract } from '@internal/contract/types';
import {
  type ModelCoordinate,
  modelStatementText,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import type { RequiredInVariants } from '@internal/sql-contract/check-expressions';
import type { SqlStorage } from '@internal/sql-contract/types';
import { type } from 'arktype';
import {
  isSqlModelStorage,
  type ModelTable,
  sameTable,
  sqlModelStorage,
  tableControlPolicy,
} from './model-storage';
import { joinedList } from './plan-text';
import { variantRowsText } from './required-column';
import type { SqlMigrationPlanOperationStep, SqlPlannerConflict } from './types';
import { variantColumnClearsOf } from './variant-column-clears';
import {
  baseOf,
  destinationOf,
  modelAt,
  originVariants,
  sameModel,
  variantValue,
} from './variant-planning';

/**
 * A variant that gains a table of its own or loses it. A plan does not move its rows, so it starts
 * with a check that the variant has none. The check runs before anything else, so its table and
 * column are named as the origin contract names them.
 */
export interface VariantStorageMove {
  /** The variant, as the origin contract names it. */
  readonly model: ModelCoordinate;
  /** The base table, which holds a row for every row of the variant. */
  readonly namespaceId: string;
  readonly table: string;
  /** The rows of the variant in the base table. */
  readonly rows: RequiredInVariants;
  /** What the move does to the variant's rows, and where the check stops. */
  readonly summary: string;
  /** How to keep the rows: the move written by hand. */
  readonly route: string;
}

/** The id of the operation that holds the check of a variant's move, in every SQL target. */
export function variantStorageMoveCheckId(table: string, rows: RequiredInVariants): string {
  return `requireNoVariantRows.${table}.${rows.values.join('.')}`;
}

function columnsText(columns: readonly string[]): string {
  return joinedList(columns.map((column) => `"${column}"`));
}

function moveText(input: {
  readonly variant: string;
  readonly base: ModelTable;
  readonly rows: RequiredInVariants;
  readonly from: ModelTable;
  readonly to: ModelTable;
  readonly key: readonly string[];
  /** The columns of the base table other variants keep, which hold the variant's values until cleared. */
  readonly kept: readonly string[];
}): { readonly summary: string; readonly route: string } {
  const { variant, base, rows, from, to } = input;
  const value = rows.values.map((each) => `'${each}'`).join(' or ');
  const toOwnTable = !sameTable(to, base);
  const by = input.key.length === 0 ? '' : ` by ${columnsText(input.key)}`;
  const move = toOwnTable
    ? `Variant "${variant}" moves from table "${from.table}" to a table of its own, "${to.table}"`
    : `Variant "${variant}" moves from its own table "${from.table}" into table "${to.table}"`;
  const copy = toOwnTable
    ? `add a data transform that copies the values of each ${variant} row from "${from.table}" into table "${to.table}"${by}. It must run after the step that creates "${to.table}" and before the steps that drop the columns of ${variant} from "${from.table}", so move those steps after it`
    : `add a data transform that copies the values of each ${variant} row from table "${from.table}" into "${to.table}"${by}. It must run after the steps that add the columns of ${variant} to "${to.table}" and before the step that drops "${from.table}" and any check over those columns, so move those steps after it`;
  return {
    summary: `${move}, and the migration does not move the values of its rows. It starts with a check that stops it before it changes anything while "${base.table}" holds a row whose "${rows.discriminatorColumn}" is ${value}.`,
    route: [
      'To keep those rows, write the move by hand in the migration that holds this check.',
      'With `prisma db update` there is none yet: write it with `prisma migration plan`, or start an empty one with `prisma migration new`, and apply it with `prisma db migrate`.',
      `In it, ${copy}.`,
      'MySQL has no data transform yet: there, write the copy as a `rawSql` step, and record beside it that raw SQL was chosen.',
      ...(input.kept.length === 0
        ? []
        : [
            `Other variants still store ${columnsText(input.kept)} in "${from.table}": on PostgreSQL the migration clears ${input.kept.length === 1 ? 'it' : 'them'} in the ${variant} rows with a \`clearVariantColumn\` step, so the copy must also run before that step; on SQLite and MySQL, the data transform must also set ${input.kept.length === 1 ? 'that column' : 'those columns'} to NULL in the ${variant} rows after copying them.`,
          ]),
      `Then delete the operation \`${variantStorageMoveCheckId(base.table, rows)}\`, which holds this check, and run node on migration.ts to write ops.json again.`,
    ].join(' '),
  };
}

function moveOf(
  model: ModelCoordinate,
  input: {
    readonly statements: readonly ResolvedMigrationStatement[];
    readonly fromContract: Contract<SqlStorage>;
    readonly contract: Contract<SqlStorage>;
  },
): VariantStorageMove | undefined {
  const { fromContract, contract } = input;
  const value = variantValue(fromContract, model);
  const originBase = baseOf(fromContract, model);
  if (value === undefined || originBase === undefined) return undefined;
  const destination = destinationOf(model, input.statements).coordinate;
  const destinationBase = baseOf(contract, destination);
  if (destinationBase === undefined) return undefined;
  const from = sqlModelStorage(fromContract, model);
  const fromBase = modelAt(fromContract, originBase);
  const to = sqlModelStorage(contract, destination);
  const toBase = sqlModelStorage(contract, destinationBase);
  if (from === undefined || to === undefined || toBase === undefined) return undefined;
  if (fromBase === undefined || !isSqlModelStorage(fromBase.storage)) return undefined;
  if (sameTable(from, fromBase.storage) === sameTable(to, toBase)) return undefined;
  const base = { namespaceId: fromBase.storage.namespaceId, table: fromBase.storage.table };
  if (!sameTable(base, toBase)) return undefined;
  if (tableControlPolicy(fromContract, base) !== 'managed') return undefined;
  if (tableControlPolicy(contract, toBase) !== 'managed') return undefined;
  const discriminator = fromBase.discriminator?.field;
  const discriminatorColumn =
    discriminator === undefined ? undefined : fromBase.storage.fields[discriminator]?.column;
  if (discriminatorColumn === undefined) return undefined;
  const rows = { discriminatorColumn, values: [value] };
  const key =
    fromContract.storage.namespaces[base.namespaceId]?.entries.table?.[base.table]?.primaryKey
      ?.columns ?? [];
  return {
    model,
    ...base,
    rows,
    ...moveText({
      variant: modelStatementText(fromContract, model),
      base,
      rows,
      from,
      to,
      key,
      kept: variantColumnClearsOf(model, input).map(({ column }) => column),
    }),
  };
}

/**
 * The variants of the origin that the destination stores in a table of their own where the origin
 * stores them in their base's table, or the other way round, while the base keeps its table. Each
 * pairs through the plan's rename statements. When the base's table changes too, the plan asks
 * about the base's rows instead. Only a base table both contracts manage counts. With no origin
 * contract nothing moves.
 */
export function planVariantStorageMoves(input: {
  readonly statements: readonly ResolvedMigrationStatement[];
  readonly fromContract: Contract<SqlStorage> | null;
  readonly contract: Contract<SqlStorage>;
}): readonly VariantStorageMove[] {
  const { fromContract } = input;
  if (fromContract === null) return [];
  return originVariants(fromContract).flatMap((model) => {
    const move = moveOf(model, { ...input, fromContract });
    return move === undefined ? [] : [move];
  });
}

/** The notice of a plan that starts with the check of a variant's move: the plan stops on a database that holds rows of the variant. */
export function variantStorageMoveNotice(move: VariantStorageMove): SqlPlannerConflict {
  return { kind: 'MIGRATION.VARIANT_ROWS_NOT_MOVED', summary: move.summary, why: move.route };
}

/** What the check of a variant's move says when it fails: the move, and the route that keeps the rows. */
export function variantStorageMoveCheckText(move: VariantStorageMove): string {
  return `${move.summary} ${move.route}`;
}

/** Whether `model`, of the origin contract, is one of the variants of `moves`. */
export function isMovedVariant(moves: readonly ModelCoordinate[], model: ModelCoordinate): boolean {
  return moves.some((moved) => sameModel(moved, model));
}

/** The strict JSON form of the mark on the check of a variant's move, which the runners act on. */
export const VariantRowsNotMovedJson = type({
  '+': 'reject',
  table: 'string',
  rows: type({ '+': 'reject', discriminatorColumn: 'string > 0', values: 'string[] > 0' }),
});

const VariantRowsNotMovedMeta = type({ variantRowsNotMoved: VariantRowsNotMovedJson });

/** The rows of a variant a move's check counts when it fails. */
export interface VariantRowsNotMoved {
  readonly table: string;
  readonly rows: RequiredInVariants;
}

/** The meta of the check of a variant's move, which the runner reads to count the variant's rows when the check fails. */
export function variantRowsNotMovedMeta(move: VariantStorageMove): {
  readonly variantRowsNotMoved: VariantRowsNotMoved;
} {
  return { variantRowsNotMoved: { table: move.table, rows: move.rows } };
}

/** The rows a step checks before a variant's move, as {@link variantRowsNotMovedMeta} marks it. */
export function variantRowsNotMovedOf(
  step: SqlMigrationPlanOperationStep,
): VariantRowsNotMoved | undefined {
  const meta = VariantRowsNotMovedMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.variantRowsNotMoved;
}

/** What a runner failure says when the check of a variant's move finds `rows` rows of the variant: their count, then the check's own text. */
export function variantRowsNotMovedSummary(
  mark: VariantRowsNotMoved,
  rows: number,
  description: string,
): string {
  return `"${mark.table}" holds ${rows} ${rows === 1 ? 'row' : 'rows'} ${variantRowsText(mark.rows)}. ${description}`;
}
