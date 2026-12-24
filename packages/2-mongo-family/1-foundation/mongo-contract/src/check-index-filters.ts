import { checkExtendedJson } from '@internal/mongo-value/extended-json';
import type { MongoContract } from './contract-types';

/**
 * Whether an object with a key of Extended JSON in an index's filter, such as `{ "$oid": "…" }`, stands for that BSON value. In a contract that release 8.0.1 wrote it does not: 8.0.1 sent it to MongoDB as an ordinary object. A contract records the shapes of the documents in all its collections or in none, and one of 8.0.1 records none. Each contract space has a contract of its own, so one can be older than another.
 */
export function filtersHoldBsonValues(contract: MongoContract): boolean {
  return Object.values(contract.storage.namespaces).every((namespace) =>
    Object.values(namespace.entries.collection ?? {}).every(
      ({ documentShapes }) => documentShapes !== undefined,
    ),
  );
}

/** Which filters of a stored contract's indexes hold a value in a form this release does not write, so that the contract's hash is not the one it would get now. Every client runs this when it reads its contract, so it only says where the value is, and `contract emit` words the right spelling. */
export function indexFilterErrors(contract: MongoContract): string[] {
  if (!filtersHoldBsonValues(contract)) return [];
  return Object.values(contract.storage.namespaces).flatMap((namespace) =>
    Object.entries(namespace.entries.collection ?? {}).flatMap(([name, collection]) =>
      (collection.indexes ?? []).flatMap((index) => {
        const checked = checkExtendedJson(index.partialFilterExpression ?? {});
        return checked.ok
          ? []
          : [
              `Collection "${name}" index "${index.name}": its filter holds a value in a form Prisma does not write, at ${checked.failure.path || 'its top level'}. Run prisma contract emit again`,
            ];
      }),
    ),
  );
}
