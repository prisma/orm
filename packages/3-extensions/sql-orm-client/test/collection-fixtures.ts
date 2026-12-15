import { type Contract, soleDomainNamespaceId } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { blindCast } from '@internal/utils/casts';
import { Collection } from '../src/collection';
import type { RelatedCollection } from '../src/relation-mutations';
import type { MockRuntime, TestContract } from './helpers';
import {
  createMockRuntime,
  deserializeTestContract,
  getTestContext,
  getTestContract,
  storedTestContract,
} from './helpers';

type SoleNamespaceModels<T extends Contract> =
  T['domain']['namespaces'][keyof T['domain']['namespaces']]['models'];

export type TestModelName = Extract<keyof SoleNamespaceModels<TestContract>, string>;

export const baseContract = getTestContract();

function contextForContract(contract: Contract<SqlStorage>): ExecutionContext<TestContract> {
  const base = getTestContext();
  if (contract === baseContract) return base;
  return { ...base, contract } as ExecutionContext<TestContract>;
}

export function createCollectionFor<ModelName extends TestModelName>(
  modelName: ModelName,
  contract: Contract<SqlStorage> = baseContract,
): {
  collection: Collection<TestContract, ModelName>;
  runtime: MockRuntime;
} {
  const runtime = createMockRuntime();
  const context = contextForContract(contract);
  const collection = new Collection({ runtime, context }, modelName, {
    namespaceId: soleDomainNamespaceId(context.contract.domain),
  });
  return {
    collection,
    runtime,
  };
}

export function relatedCollectionOf(
  context: ExecutionContext<Contract<SqlStorage>> = getTestContext(),
): RelatedCollection {
  const runtime = createMockRuntime();
  return (relation) =>
    new Collection({ runtime, context }, relation.to, { namespaceId: relation.toNamespace });
}

export function createCollection() {
  return createCollectionFor('User');
}

export function withReturningCapability(contract: TestContract = baseContract): TestContract {
  return {
    ...contract,
    requiredCapabilities: [...new Set([...contract.requiredCapabilities, 'db.returning'])].sort(),
  } as unknown as TestContract;
}

export function withoutDefaultInInsert(contract: TestContract = baseContract): TestContract {
  const raw = storedTestContract(contract);
  const capabilities = raw['requiredCapabilities'] as readonly string[] | undefined;
  raw['requiredCapabilities'] = (capabilities ?? []).filter((key) => key !== 'db.defaultInInsert');
  return deserializeTestContract(raw);
}

export function withTarget(contract: TestContract, target: string): TestContract {
  return blindCast<TestContract, 'the graph builders read contract.target as a plain string field'>(
    { ...contract, target },
  );
}

export function withoutCapabilityKeys(
  contract: TestContract,
  keys: readonly string[],
): TestContract {
  const raw = storedTestContract(contract);
  const capabilities = raw['requiredCapabilities'] as readonly string[] | undefined;
  raw['requiredCapabilities'] = (capabilities ?? []).filter(
    (capability) => !keys.includes(capability.slice(capability.indexOf('.') + 1)),
  );
  return deserializeTestContract(raw);
}

export function createReturningCollectionWithoutCapabilities<ModelName extends TestModelName>(
  modelName: ModelName,
  keys: readonly string[],
): {
  collection: Collection<TestContract, ModelName>;
  runtime: MockRuntime;
} {
  const runtime = createMockRuntime();
  const context = contextForContract(
    withReturningCapability(withoutCapabilityKeys(baseContract, keys)),
  );
  const collection = new Collection({ runtime, context }, modelName, {
    namespaceId: soleDomainNamespaceId(context.contract.domain),
  });
  return { collection, runtime };
}

export function createReturningCollectionWithoutDefaultInInsert<ModelName extends TestModelName>(
  modelName: ModelName,
): {
  collection: Collection<TestContract, ModelName>;
  runtime: MockRuntime;
} {
  const runtime = createMockRuntime();
  const context = contextForContract(withReturningCapability(withoutDefaultInInsert()));
  const collection = new Collection({ runtime, context }, modelName, {
    namespaceId: soleDomainNamespaceId(context.contract.domain),
  });
  return { collection, runtime };
}

export function createReturningCollectionFor<ModelName extends TestModelName>(
  modelName: ModelName,
): {
  collection: Collection<TestContract, ModelName>;
  runtime: MockRuntime;
} {
  const runtime = createMockRuntime();
  const context = contextForContract(withReturningCapability());
  const collection = new Collection({ runtime, context }, modelName, {
    namespaceId: soleDomainNamespaceId(context.contract.domain),
  });
  return {
    collection,
    runtime,
  };
}
