import type { ContractWithDomain } from '@internal/contract/types';
import type { RowsWithoutValue } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import { fieldOfColumn } from './field-of-column';
import type { SqlMigrationPlanOperationStep } from './types';

/** What a step's `meta.requiredColumn` holds in an `ops.json`. */
export const RequiredColumnJson = type({
  '+': 'reject',
  table: 'string',
  column: 'string',
  reason: "'nullValues' | 'newField' | 'backfillMissedRows'",
  'variant?': type({ '+': 'reject', discriminator: 'string', values: 'string[] > 0' }),
});

const RequiredColumnMeta = type({ requiredColumn: RequiredColumnJson });

/**
 * The rows of variants that share their base's table: those whose discriminator column holds one of
 * `values`, as the column stores them.
 */
export interface VariantRows {
  readonly discriminator: string;
  readonly values: readonly string[];
}

/**
 * Where a column that is to become required finds no value. A column that stores a field of
 * variants sharing their base's table is required in those variants' rows only.
 */
export interface RequiredColumn {
  readonly table: string;
  readonly column: string;
  readonly reason: RowsWithoutValue['reason'];
  readonly variant?: VariantRows;
}

/**
 * The meta of a step that fails when rows have no value for a column that is to become required:
 * rows hold NULL in it, or, for a new column that can be added to an empty table only, the table
 * has rows. When the step fails, the runner counts those rows.
 */
export function requiredColumnMeta(
  table: string,
  column: string,
  reason: RowsWithoutValue['reason'],
  variant?: VariantRows,
): { readonly requiredColumn: RequiredColumn } {
  return { requiredColumn: { table, column, reason, ...ifDefined('variant', variant) } };
}

/** The condition, in words, that limits rows to those of `variant`: `whose "type" is 'bug'`. */
function variantRowsText(variant: VariantRows): string {
  return `whose "${variant.discriminator}" is ${variant.values.map((value) => `'${value}'`).join(' or ')}`;
}

/** The column a step checks before it becomes required, as {@link requiredColumnMeta} marks it. */
export function requiredColumnOf(step: SqlMigrationPlanOperationStep): RequiredColumn | undefined {
  const meta = RequiredColumnMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.requiredColumn;
}

/** What a runner failure says of the rows a column that is to become required has no value in. */
export function rowsWithoutValueSummary(required: RequiredColumn, rows: number): string {
  const { table, column, variant } = required;
  const ofVariant = variant === undefined ? '' : ` ${variantRowsText(variant)}`;
  if (required.reason === 'newField') {
    return variant === undefined
      ? `"${table}" has ${rows} ${rows === 1 ? 'row' : 'rows'}, so the new required column "${column}" cannot be added: it can be added to an empty table only.`
      : `"${table}" has ${rows} ${rows === 1 ? 'row' : 'rows'}${ofVariant}, so the new column "${column}" cannot be required in them: it can be required only while there are none.`;
  }
  const counted = `${rows} ${rows === 1 ? 'row' : 'rows'} of "${table}"${ofVariant}`;
  if (required.reason === 'backfillMissedRows') {
    return `${counted} still ${rows === 1 ? 'holds' : 'hold'} NULL in "${column}" after its backfill step, so it cannot become required.`;
  }
  return `${counted} ${rows === 1 ? 'holds' : 'hold'} NULL in "${column}", so it cannot become required.`;
}

/** A step of a plan that marks a column as becoming required. */
export interface RequiredColumnMark<TOperation> {
  readonly operation: TOperation;
  readonly operationIndex: number;
  readonly required: RequiredColumn;
}

function migrationRange(
  edges: readonly { readonly operationCount: number }[],
  operationIndex: number,
  operationCount: number,
): { readonly start: number; readonly end: number } {
  let start = 0;
  for (const edge of edges) {
    const end = start + edge.operationCount;
    if (operationIndex < end) return { start, end };
    start = end;
  }
  return { start: 0, end: operationCount };
}

/** A step of a plan's operation that carries a mark, with the mark it carries. */
export interface MarkedStep<TOperation, TMark> {
  readonly operation: TOperation;
  readonly operationIndex: number;
  readonly step: SqlMigrationPlanOperationStep;
  readonly mark: TMark;
}

/**
 * The steps of `operations` that belong to the same migration as the operation at `operationIndex`
 * and carry a mark `markOf` reads, in plan order: `edges` say how many operations each migration of
 * the plan has.
 */
export function marksOfMigration<
  TOperation extends {
    readonly precheck: readonly SqlMigrationPlanOperationStep[];
    readonly execute: readonly SqlMigrationPlanOperationStep[];
    readonly postcheck: readonly SqlMigrationPlanOperationStep[];
  },
  TMark,
>(
  operations: readonly TOperation[],
  edges: readonly { readonly operationCount: number }[],
  operationIndex: number,
  markOf: (step: SqlMigrationPlanOperationStep) => TMark | undefined,
): readonly MarkedStep<TOperation, TMark>[] {
  const { start, end } = migrationRange(edges, operationIndex, operations.length);
  return operations.slice(start, end).flatMap((operation, offset) =>
    [...operation.precheck, ...operation.execute, ...operation.postcheck].flatMap((step) => {
      const mark = markOf(step);
      return mark === undefined ? [] : [{ operation, operationIndex: start + offset, step, mark }];
    }),
  );
}

/** The marks of the steps that mark a column as becoming required, as {@link marksOfMigration} finds them. */
export function requiredColumnsOfMigration<
  TOperation extends {
    readonly precheck: readonly SqlMigrationPlanOperationStep[];
    readonly execute: readonly SqlMigrationPlanOperationStep[];
    readonly postcheck: readonly SqlMigrationPlanOperationStep[];
  },
>(
  operations: readonly TOperation[],
  edges: readonly { readonly operationCount: number }[],
  operationIndex: number,
): readonly RequiredColumnMark<TOperation>[] {
  return marksOfMigration(operations, edges, operationIndex, requiredColumnOf).map(
    ({ operation, operationIndex: index, mark }) => ({
      operation,
      operationIndex: index,
      required: mark,
    }),
  );
}

/**
 * The mark of a column required in the rows of several variants, as one mark per variant, so that
 * each is counted and named on its own.
 */
function perVariant<TOperation>(
  mark: RequiredColumnMark<TOperation>,
): readonly RequiredColumnMark<TOperation>[] {
  const { variant } = mark.required;
  if (variant === undefined || variant.values.length < 2) return [mark];
  return variant.values.map((value) => ({
    ...mark,
    required: { ...mark.required, variant: { ...variant, values: [value] } },
  }));
}

function sameRows(a: RequiredColumn, b: RequiredColumn): boolean {
  return (
    a.table === b.table &&
    a.column === b.column &&
    JSON.stringify(a.variant?.values) === JSON.stringify(b.variant?.values)
  );
}

/**
 * A runner failure's summary and reports for the rows that columns becoming required have no value
 * in. The failed operation's marks are counted first, and the first of them with such rows is the
 * one the summary names; undefined when none has any. The other marks of the same migration are
 * counted after it, until a count fails, such as for a column an earlier operation adds, so that
 * the advice can name every field that needs a value. A column required in the rows of several
 * variants is counted and named for each variant.
 */
export async function rowsWithoutValueFailure<TOperation>(input: {
  readonly failed: readonly RequiredColumnMark<TOperation>[];
  readonly others: readonly RequiredColumnMark<TOperation>[];
  readonly count: (mark: RequiredColumnMark<TOperation>) => Promise<number>;
  readonly contract: ContractWithDomain;
  /** Whether the target's `dataTransform` takes an `invariantId`; see {@link RowsWithoutValue}. */
  readonly dataTransformTakesInvariant?: true;
}): Promise<
  { readonly summary: string; readonly reports: readonly RowsWithoutValue[] } | undefined
> {
  const report = (mark: RequiredColumnMark<TOperation>, rows: number): RowsWithoutValue => ({
    field: fieldOfColumn(
      input.contract,
      mark.required.table,
      mark.required.column,
      mark.required.variant?.values[0],
    ),
    reason: mark.required.reason,
    rows,
    operationIndex: mark.operationIndex,
    ...ifDefined('dataTransformTakesInvariant', input.dataTransformTakesInvariant),
  });
  const failed = input.failed.flatMap(perVariant);
  const others = input.others.flatMap(perVariant);
  for (const [index, mark] of failed.entries()) {
    const rows = await input.count(mark);
    if (rows === 0) continue;
    const reports = [report(mark, rows)];
    const rest = [...failed.slice(index + 1), ...others].filter(
      (other, position, all) =>
        !sameRows(other.required, mark.required) &&
        all.findIndex((earlier) => sameRows(earlier.required, other.required)) === position,
    );
    for (const other of rest) {
      let otherRows: number;
      try {
        otherRows = await input.count(other);
      } catch {
        break;
      }
      if (otherRows > 0) reports.push(report(other, otherRows));
    }
    return { summary: rowsWithoutValueSummary(mark.required, rows), reports };
  }
  return undefined;
}
