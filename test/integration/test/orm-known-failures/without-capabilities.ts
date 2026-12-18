import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';

export function withoutCapabilities<TContract extends Contract<SqlStorage>>(
  context: ExecutionContext<TContract>,
  removed: readonly string[],
): ExecutionContext<TContract> {
  const requiredCapabilities = context.contract.requiredCapabilities.filter(
    (capability) => !removed.includes(capability),
  );
  return { ...context, contract: { ...context.contract, requiredCapabilities } };
}
