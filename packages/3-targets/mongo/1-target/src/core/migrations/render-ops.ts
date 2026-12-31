import { encodeBsonValues } from '@internal/family-mongo/migration';
import type { MigrationPlanOperation, OpFactoryCall } from '@internal/framework-components/control';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { isThenable } from '@internal/utils/promise';
import { mongoTargetError } from '../mongo-target-errors';
import { isMongoOpFactoryCall } from './op-factory-call';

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

/** The operations `calls` lower to. A call that is not one of this target's is lowered through its own `toOp()`, and its operation must be a MongoDB one, whose BSON values are then put in stored form. */
export function renderOps(
  calls: ReadonlyArray<OpFactoryCall>,
): (AnyMongoMigrationOperation | Promise<AnyMongoMigrationOperation>)[] {
  return calls.map((call) => {
    if (isMongoOpFactoryCall(call)) return call.toOp();
    const lowered = call.toOp();
    if (!isThenable(lowered)) return checkedMongoOperation(lowered, call.factoryName);
    const checked = lowered.then((op) => checkedMongoOperation(op, call.factoryName));
    checked.catch(() => undefined);
    return checked;
  });
}
