import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { Collection } from '../src/collection';
import type { Contract } from './fixtures/polymorphism-update-defaults/generated/contract';
import contractJson from './fixtures/polymorphism-update-defaults/generated/contract.json' with {
  type: 'json',
};
import { buildTestContextFromContract, createMockRuntime } from './helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const context = buildTestContextFromContract(contract);

/** Tasks, bugs in the same table, and features in their own table, where both tables have an update default and a column named `title`. */
export function updateDefaultsPoly() {
  const tasks = new Collection({ runtime: createMockRuntime(), context }, 'Task', {
    namespaceId: 'public',
  });
  return { contract, context, tasks };
}
