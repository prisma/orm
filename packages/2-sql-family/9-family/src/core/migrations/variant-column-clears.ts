import type { Contract } from '@internal/contract/types';
import {
  type FieldCoordinate,
  fieldStatementText,
  type ModelCoordinate,
  modelStatementText,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import type { RequiredInVariants } from '@internal/sql-contract/check-expressions';
import type { SqlStorage } from '@internal/sql-contract/types';
import { handWrittenMigrationSteps } from './hand-written-migration';
import {
  exactName,
  fieldsStoring,
  sameTable,
  sqlModelStorage,
  tableControlPolicy,
} from './model-storage';
import { joinedList } from './plan-text';
import { baseOf, destinationOf, modelAt, originVariants, variantValue } from './variant-planning';

/**
 * A field of a variant that shares its base's table, stored in a column the destination keeps for
 * other variants' fields but no longer stores the variant's field in, because the field was
 * removed or renamed, or the variant moves to a table of its own. The plan sets the column to NULL in the variant's rows, which loses the field's values,
 * so the plan asks about it. It runs after the plan's structural changes, which drop or rewrite a
 * derived required check over the column, and after the rewrites of a variant's stored value; the
 * plan renames neither its table nor its column, and it names the discriminator column and the
 * variant's value as the destination does.
 */
export interface VariantColumnClear {
  /** The field, as the origin contract names it. */
  readonly field: FieldCoordinate;
  readonly namespaceId: string;
  readonly table: string;
  readonly column: string;
  /** The rows of the variant. */
  readonly rows: RequiredInVariants;
  /** How to keep the values, which the question repeats. */
  readonly keepDataAdvice: string;
}

function keepDataAdvice(
  contract: Contract<SqlStorage>,
  field: FieldCoordinate,
  table: string,
  column: string,
  others: readonly FieldCoordinate[],
): string {
  const name = fieldStatementText(contract, field);
  const sharing = others.map((other) => `"${fieldStatementText(contract, other)}"`);
  const stores = `field${sharing.length === 1 ? '' : 's'} ${joinedList(sharing)}`;
  return `Column "${column}" of "${table}" also stores ${stores}, so it stays, and a rename of "${name}" cannot move it either: \`--rename ${name}:<new name>\` is refused for that reason. Moving the values of one field out of a column it shares with others is a data migration, which a plan does not write. To keep the data with \`prisma migration plan\`, write this change as a hand-written migration instead: ${handWrittenMigrationSteps(`the values of field "${name}" in column "${column}" into the column that now stores them`)}`;
}

function movedValuesAdvice(variant: string, column: string, table: string, to: string): string {
  return `Variant "${variant}" moves to a table of its own, "${to}", and the check at the start of the migration stops it while "${table}" holds a row of "${variant}". A hand-written copy of those rows into "${to}" runs before this step, which then clears the copied values from column "${column}" of "${table}".`;
}

function clearsOf(
  model: ModelCoordinate,
  input: {
    readonly statements: readonly ResolvedMigrationStatement[];
    readonly fromContract: Contract<SqlStorage>;
    readonly contract: Contract<SqlStorage>;
  },
): readonly VariantColumnClear[] {
  const { fromContract, contract } = input;
  const base = baseOf(fromContract, model);
  const from = sqlModelStorage(fromContract, model);
  const baseStorage = base === undefined ? undefined : sqlModelStorage(fromContract, base);
  if (variantValue(fromContract, model) === undefined) return [];
  if (from === undefined || baseStorage === undefined) return [];
  if (!sameTable(from, baseStorage)) return [];
  const destination = destinationOf(model, input.statements).coordinate;
  const value = variantValue(contract, destination);
  if (value === undefined) return [];
  const to = sqlModelStorage(contract, destination);
  const destinationBase = baseOf(contract, destination);
  const toBase =
    destinationBase === undefined ? undefined : sqlModelStorage(contract, destinationBase);
  if (to === undefined || toBase === undefined) return [];
  if (!sameTable(toBase, from) || tableControlPolicy(fromContract, from) !== 'managed') return [];
  const moved = !sameTable(to, toBase);
  const discriminator =
    destinationBase === undefined
      ? undefined
      : modelAt(contract, destinationBase)?.discriminator?.field;
  const discriminatorColumn =
    discriminator === undefined ? undefined : toBase.fields[discriminator]?.column;
  if (discriminatorColumn === undefined) return [];
  const kept = new Set(
    [...(moved ? [] : Object.values(to.fields)), ...Object.values(toBase.fields)].map(
      ({ column }) => column,
    ),
  );
  return Object.entries(from.fields).flatMap(([field, { column }]) => {
    if (kept.has(column)) return [];
    const others = fieldsStoring(contract, toBase, column, exactName);
    if (others.length === 0) return [];
    const coordinate = { ...model, field };
    return [
      {
        field: coordinate,
        namespaceId: from.namespaceId,
        table: from.table,
        column,
        rows: { discriminatorColumn, values: [value] },
        keepDataAdvice: moved
          ? movedValuesAdvice(modelStatementText(fromContract, model), column, from.table, to.table)
          : keepDataAdvice(fromContract, coordinate, from.table, column, others),
      },
    ];
  });
}

/** The clears of `model`, a variant of the origin contract, as {@link planVariantColumnClears} plans them. */
export function variantColumnClearsOf(
  model: ModelCoordinate,
  input: {
    readonly statements: readonly ResolvedMigrationStatement[];
    readonly fromContract: Contract<SqlStorage>;
    readonly contract: Contract<SqlStorage>;
  },
): readonly VariantColumnClear[] {
  return clearsOf(model, input);
}

/**
 * The fields of variants sharing their base's table whose column the destination keeps for other
 * variants' fields but no longer stores the variant's field in. The plan clears their values from
 * the variant's rows, and asks about it. A variant that moves to a table of its own while its base
 * keeps its table is cleared too, after the copy a hand-written migration makes, and not asked
 * about: the check at the start of the plan guarantees the plan loses none of its values. A
 * variant the destination removes is not cleared. With no origin contract nothing is cleared.
 */
export function planVariantColumnClears(input: {
  readonly statements: readonly ResolvedMigrationStatement[];
  readonly fromContract: Contract<SqlStorage> | null;
  readonly contract: Contract<SqlStorage>;
}): readonly VariantColumnClear[] {
  const { fromContract } = input;
  if (fromContract === null) return [];
  return originVariants(fromContract).flatMap((model) =>
    clearsOf(model, { ...input, fromContract }),
  );
}
