import { type ContractWithDomain, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SchemaOwnership } from '@internal/framework-components/control';
import { hasCollection } from './mongo-model-coordinates';

/** Whether `collection` is another contract space's: the planned contract does not declare it and some contract space does. */
export function ownedByAnotherSpace(
  collection: string,
  contract: ContractWithDomain,
  ownership: SchemaOwnership | undefined,
): boolean {
  return (
    ownership !== undefined &&
    !hasCollection(contract, collection) &&
    ownership.declaresEntity({
      namespaceId: UNBOUND_NAMESPACE_ID,
      entityKind: 'collection',
      entityName: collection,
    })
  );
}
