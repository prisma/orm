import type { ControlPolicy } from '@internal/contract/types';
import { collectionControlPolicyOf } from './collection-control-policies';
import type { MongoCollectionInput } from './ir/mongo-collection';

/** The collections a contract declares, with the contract's default control policy: together they decide which collections get a validator. */
export interface DeclaredCollections {
  readonly collections: Readonly<Record<string, Pick<MongoCollectionInput, 'control' | 'options'>>>;
  readonly defaultControlPolicy: ControlPolicy | undefined;
}

/** Whether `name` gets a validator: its control policy is `managed`, and its options do not make it a time-series collection, on which MongoDB refuses one. */
export function getsValidator(name: string, declared: DeclaredCollections): boolean {
  const collection = Object.hasOwn(declared.collections, name)
    ? declared.collections[name]
    : undefined;
  const policy = collectionControlPolicyOf(name, {
    collections: { [name]: collection?.control },
    defaultControlPolicy: declared.defaultControlPolicy,
  });
  return policy === 'managed' && collection?.options?.timeseries === undefined;
}
