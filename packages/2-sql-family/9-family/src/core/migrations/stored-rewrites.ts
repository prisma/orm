import type { Contract } from '@internal/contract/types';
import type { TypeLookups } from '@internal/framework-components/codec';
import {
  type MigrationOperationPolicy,
  type ModelCoordinate,
  modelStatementText,
  type OpFactoryCall,
  type ResolvedMigrationStatement,
  type ValueObjectFieldCoordinate,
} from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { notOk, ok, type Result } from '@internal/utils/result';
import { planEnumValueRewrites, type StoredValueRewrite } from './enum-value-planning';
import { COMMANDS_ALLOWING_EVERY_CHANGE, joinedList } from './plan-text';
import type { SchemaTables } from './schema-tables';
import type { ReusedTable, StorageRenames } from './storage-renames';
import {
  type StoredValueCallClasses,
  type StoredValueSubject,
  storedValueOperationIndexes,
  storedValueSubjects,
} from './stored-value-calls';
import type { SqlPlannerConflict } from './types';
import {
  planValueObjectFieldFills,
  type StoredKeyFill,
  unnamedFieldFillOf,
} from './value-object-field-fills';
import { planValueObjectFieldRewrites, type StoredKeyRewrite } from './value-object-field-planning';
import { planVariantRowRewrites, type VariantRowRewrite } from './variant-planning';

/** A rewrite of stored data a plan makes: a key of value object JSON, a key filled, a stored value, or the rows of a variant. */
export type StoredRewrite =
  | StoredKeyRewrite
  | StoredKeyFill
  | StoredValueRewrite
  | VariantRowRewrite;

/** How a target builds the calls that carry out each kind of stored rewrite, each call with the rewrite it carries out. */
export interface StoredRewriteCalls<TCall extends OpFactoryCall, TRemoval extends TCall> {
  storedKeyCalls(rewrites: readonly StoredKeyRewrite[]): ReadonlyMap<TCall, StoredKeyRewrite>;
  storedKeyFillCalls(fills: readonly StoredKeyFill[]): ReadonlyMap<TCall, StoredKeyFill>;
  storedValueCalls(rewrites: readonly StoredValueRewrite[]): ReadonlyMap<TCall, StoredValueRewrite>;
  variantRowCalls(rewrites: readonly VariantRowRewrite[]): ReadonlyMap<TCall, VariantRowRewrite>;
  /** The call that deletes every row of a removed model's table, which a new model keeps. */
  reusedTableCall(reused: ReusedTable): TCall;
  readonly storedValueClasses: StoredValueCallClasses<TRemoval>;
}

/** The calls of a plan's stored rewrites, with what the planner reports of them. */
export interface PlannedStoredRewrites<TCall extends OpFactoryCall> {
  /** Key renames and removals first, then fills, stored values and variant rows, as the plan runs them. */
  readonly calls: readonly TCall[];
  /**
   * The deletions of every row of a removed model's table that a new model keeps, which a target
   * puts before the diff's structural calls, so the new model starts with no rows.
   */
  readonly reusedTableCalls: readonly TCall[];
  /** The positions, among the plan's operations, of the operations that carry out `statement`. */
  operationIndexes(
    planCalls: readonly OpFactoryCall[],
    statement: ResolvedMigrationStatement,
  ): readonly number[];
  readonly storedValues: ReadonlyMap<OpFactoryCall, StoredValueSubject>;
  readonly storedKeys: ReadonlyMap<OpFactoryCall, ValueObjectFieldCoordinate>;
  /** The row deletions of removed variants and of reused tables, each with the model whose rows it deletes, as the origin names it. */
  readonly rowDeletions: ReadonlyMap<OpFactoryCall, ModelCoordinate>;
  /** The variants of the origin the destination no longer has. */
  readonly removedVariants: readonly ModelCoordinate[];
}

/**
 * The rename that keeps a reused table's rows, when one can: to the only new model stored in the
 * table, which must be a variant of the same base model when the removed one is a variant.
 */
function keepingRename(
  fromContract: Contract<SqlStorage>,
  contract: Contract<SqlStorage>,
  reused: ReusedTable,
  stored: readonly ModelCoordinate[],
): string | undefined {
  const [only] = stored;
  if (only === undefined || stored.length > 1) return undefined;
  const base = (contract: Contract<SqlStorage>, model: ModelCoordinate) =>
    contract.domain.namespaces[model.namespaceId]?.models[model.model]?.base;
  const from = base(fromContract, reused.model);
  const to = base(contract, only);
  if (from?.namespace !== to?.namespace || from?.model !== to?.model) return undefined;
  return `--rename ${modelStatementText(fromContract, reused.model)}:${modelStatementText(contract, only)}`;
}

function reusedTableRefused(
  reused: ReusedTable,
  call: OpFactoryCall,
  storageRenames: StorageRenames,
  policy: MigrationOperationPolicy,
  contracts: {
    readonly fromContract: Contract<SqlStorage>;
    readonly contract: Contract<SqlStorage>;
  },
): SqlPlannerConflict {
  const allowed = joinedList(policy.allowedOperationClasses.map((c) => `"${c}"`));
  const stored = storageRenames.destinationModelsIn(reused);
  const rename = keepingRename(contracts.fromContract, contracts.contract, reused, stored);
  const removedName = `"${modelStatementText(contracts.fromContract, reused.model)}"`;
  const addedNames = stored.map((model) => `"${modelStatementText(contracts.contract, model)}"`);
  const instead =
    rename === undefined
      ? 'Make'
      : `To keep them as rows of ${joinedList(addedNames)}, pass \`${rename}\`, which needs no "${call.operationClass}" change. To let them go, make`;
  return {
    kind: 'unsupportedOperation',
    summary: `Cannot delete the rows of model ${removedName}: this command allows only ${allowed} changes`,
    why: `Your contract removes model ${removedName} and adds ${stored.length === 1 ? 'model' : 'models'} ${joinedList(addedNames)}, stored in the same table, "${reused.table}". The rows of ${removedName} are still there. Deleting those rows is a "${call.operationClass}" change. ${instead} the change with a command that allows "${call.operationClass}" changes, such as ${COMMANDS_ALLOWING_EVERY_CHANGE}.`,
    refusedOperationClass: call.operationClass,
    location: { namespaceId: reused.namespaceId, entityKind: 'table', entityName: reused.table },
  };
}

/**
 * The stored rewrites of a plan, as the target's calls: the key rewrites and fills of value object
 * fields, the stored value rewrites of enum values, the row rewrites of variants, and the deletion
 * of the rows of each removed model whose table a new model keeps. The first kind a plan refuses is
 * the plan's failure.
 */
export function planStoredRewrites<TCall extends OpFactoryCall, TRemoval extends TCall>(input: {
  readonly statements: readonly ResolvedMigrationStatement[];
  readonly fromContract: Contract<SqlStorage> | null;
  readonly contract: Contract<SqlStorage>;
  readonly tables: SchemaTables;
  readonly types: TypeLookups;
  readonly policy: MigrationOperationPolicy;
  /** The renames of the plan, which find the reused tables; `undefined` with no origin contract. */
  readonly storageRenames: StorageRenames | undefined;
  readonly calls: StoredRewriteCalls<TCall, TRemoval>;
}): Result<PlannedStoredRewrites<TCall>, SqlPlannerConflict> {
  const { statements, fromContract, contract, tables, types } = input;
  const keyRewrites = planValueObjectFieldRewrites({ statements, fromContract, contract, tables });
  if (!keyRewrites.ok) return notOk(keyRewrites.failure);
  const fills = planValueObjectFieldFills({
    statements,
    fromContract,
    contract,
    tables,
    types,
    unnamed: unnamedFieldFillOf(input.policy),
  });
  if (!fills.ok) return notOk(fills.failure);
  const valueRewrites = planEnumValueRewrites({
    statements,
    fromContract,
    contract,
    tables,
    codecs: types.codecLookup,
  });
  if (!valueRewrites.ok) return notOk(valueRewrites.failure);
  const variantRewrites = planVariantRowRewrites({ statements, fromContract, contract, tables });
  if (!variantRewrites.ok) return notOk(variantRewrites.failure);

  const storedKeyCalls = input.calls.storedKeyCalls(keyRewrites.value);
  const storedKeyFillCalls = input.calls.storedKeyFillCalls(fills.value);
  const storedValueCalls = input.calls.storedValueCalls(valueRewrites.value);
  const variantRowCalls = input.calls.variantRowCalls(variantRewrites.value);
  const reusedTableCalls = new Map<TCall, ReusedTable>();
  const { storageRenames } = input;
  for (const reused of storageRenames?.reusedTables() ?? []) {
    if (
      storageRenames === undefined ||
      fromContract === null ||
      !tables.hasTable(reused.namespaceId, reused.table)
    ) {
      continue;
    }
    const call = input.calls.reusedTableCall(reused);
    if (!input.policy.allowedOperationClasses.includes(call.operationClass)) {
      return notOk(
        reusedTableRefused(reused, call, storageRenames, input.policy, { fromContract, contract }),
      );
    }
    reusedTableCalls.set(call, reused);
  }
  const rewrites = new Map<OpFactoryCall, StoredRewrite>([
    ...storedKeyCalls,
    ...storedKeyFillCalls,
    ...storedValueCalls,
    ...variantRowCalls,
  ]);
  return ok({
    calls: [
      ...storedKeyCalls.keys(),
      ...storedKeyFillCalls.keys(),
      ...storedValueCalls.keys(),
      ...variantRowCalls.keys(),
    ],
    reusedTableCalls: [...reusedTableCalls.keys()],
    operationIndexes: (planCalls, statement) =>
      storedValueOperationIndexes(planCalls, rewrites, statement),
    storedValues: storedValueSubjects(storedValueCalls, input.calls.storedValueClasses),
    storedKeys: new Map(
      [...storedKeyCalls, ...storedKeyFillCalls].map(([call, change]) => [
        call,
        change.valueObjectField,
      ]),
    ),
    rowDeletions: new Map([
      ...[...variantRowCalls].flatMap(
        ([call, rewrite]): readonly [OpFactoryCall, ModelCoordinate][] =>
          rewrite.to === undefined ? [[call, rewrite.model]] : [],
      ),
      ...[...reusedTableCalls].map(([call, { model }]): [OpFactoryCall, ModelCoordinate] => [
        call,
        model,
      ]),
    ]),
    removedVariants: variantRewrites.value.flatMap(({ model, removed }) =>
      removed ? [model] : [],
    ),
  });
}
