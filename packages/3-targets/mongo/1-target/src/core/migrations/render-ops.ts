import type { OpFactoryCall } from '@internal/framework-components/control';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { InvariantError } from '@internal/utils/invariant-error';
import { isMongoOpFactoryCall } from './op-factory-call';

export function renderOps(
  calls: ReadonlyArray<OpFactoryCall>,
): (AnyMongoMigrationOperation | Promise<AnyMongoMigrationOperation>)[] {
  return calls.map((call) => {
    if (!isMongoOpFactoryCall(call)) {
      throw new InvariantError(
        `renderOps was given the call "${call.factoryName}", which is not one of the MongoDB target's calls.`,
      );
    }
    return call.toOp();
  });
}
