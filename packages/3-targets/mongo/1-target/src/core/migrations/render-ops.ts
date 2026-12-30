import { encodeBsonValues } from '@internal/family-mongo/migration';
import type { MigrationPlanOperation, OpFactoryCall } from '@internal/framework-components/control';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { ifDefined } from '@internal/utils/defined';
import { isThenable } from '@internal/utils/promise';
import { isStructuredError, type StructuredError } from '@internal/utils/structured-error';
import { adviceOfSteps, mongoTargetError } from '../mongo-target-errors';
import { isMongoOpFactoryCall, type OpFactoryCall as MongoOpFactoryCall } from './op-factory-call';

/** A MongoDB operation runs checks and either commands or queries, and names no SQL target. */
function isMongoOperation(op: MigrationPlanOperation): op is AnyMongoMigrationOperation {
  const steps = Reflect.get(op, 'execute') ?? Reflect.get(op, 'run');
  return (
    Reflect.get(op, 'target') === undefined &&
    Array.isArray(Reflect.get(op, 'precheck')) &&
    Array.isArray(steps) &&
    Array.isArray(Reflect.get(op, 'postcheck'))
  );
}

function checkedMongoOperation(op: MigrationPlanOperation, factoryName: string) {
  if (isMongoOperation(op)) return encodeBsonValues(op);
  throw mongoTargetError(
    'MIGRATION.INVALID_OPERATION_ENTRY',
    `The call "${factoryName}" lowered to the operation "${op.id}", which is not a MongoDB operation.`,
    { meta: { context: 'renderOps', factoryName, operationId: op.id } },
  );
}

/**
 * The refusal of a value, without the steps about a `migration.ts`. The factories don't know whether a `migration.ts` or the planner calls them, so their advice begins with the steps for the contract and goes on with those for a `migration.ts`, after the step that follows `contract emit`, or, for an index to drop, from the step that asks whether the user wrote the drop. A call of the planner comes from the contract, and no `migration.ts` has the operation yet.
 */
function forContract(error: StructuredError): StructuredError {
  const steps = error.nextActions ?? [];
  const emit = steps.findIndex(({ command }) => command === '{bin} contract emit');
  const ownDrop = steps.findIndex(({ label }) => label.startsWith('If you wrote this dropIndex'));
  const end = emit === -1 ? ownDrop : emit + 2;
  if (error.code !== 'MIGRATION.INVALID_OPERATION_ENTRY' || end === -1) return error;
  const refused = mongoTargetError(error.code, error.message, {
    ...ifDefined('why', error.why),
    ...adviceOfSteps(steps.slice(0, end)),
    ...ifDefined('meta', error.meta),
    ...ifDefined('cause', error.cause),
  });
  if (error.stack !== undefined) refused.stack = error.stack;
  return refused;
}

function loweredFromContract(call: MongoOpFactoryCall) {
  try {
    return call.toOp();
  } catch (error) {
    throw isStructuredError(error) ? forContract(error) : error;
  }
}

/** The operations `calls` lower to. A call that is not one of this target's is lowered through its own `toOp()`, and its operation must be a MongoDB one, whose BSON values are then put in stored form. */
export function renderOps(
  calls: ReadonlyArray<OpFactoryCall>,
): (AnyMongoMigrationOperation | Promise<AnyMongoMigrationOperation>)[] {
  return calls.map((call) => {
    if (isMongoOpFactoryCall(call)) return loweredFromContract(call);
    const lowered = call.toOp();
    if (!isThenable(lowered)) return checkedMongoOperation(lowered, call.factoryName);
    const checked = lowered.then((op) => checkedMongoOperation(op, call.factoryName));
    checked.catch(() => undefined);
    return checked;
  });
}
