import type { Contract } from '@internal/contract/types';
import { APP_SPACE_ID, isPrismaContractSpace } from '@internal/framework-components/control';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import {
  holdsPrismaRecords,
  isReservedCollectionName,
  PRISMA_COLLECTION_NAMES,
  PRISMA_COLLECTION_PREFIX,
  RELEASE_CANDIDATE_COLLECTION_NAME,
  SWAP_COLLECTION_PREFIX,
} from '../prisma-collections';

/**
 * The collections of a contract space other than `_prisma` that take a name reserved for Prisma's own collections. Only the `_prisma` space's contract may declare them, so Prisma's collections are never mixed with a project's own.
 */
export function reservedCollectionUses(spaceId: string, contract: Contract): readonly string[] {
  if (isPrismaContractSpace(spaceId)) return [];
  return Object.values(contract.storage.namespaces)
    .flatMap(({ entries }) => Object.keys(entries['collection'] ?? {}))
    .filter(isReservedCollectionName);
}

/** Whether `from`, the contract a plan starts from, maps a model of `spaceId` to `collection`; `undefined` when the plan has no such contract. */
export function reservedCollectionMappedBy(
  spaceId: string,
  collection: string,
  from: Contract | null,
): boolean | undefined {
  return from === null ? undefined : reservedCollectionUses(spaceId, from).includes(collection);
}

export function reservedCollectionSummary(collection: string): string {
  return `Collection "${collection}" of this contract takes a name reserved for Prisma's own collections.`;
}

/**
 * Why a contract may not map a model to the collection `name`, and what to do instead. `mappedBefore` says whether the contract the plan starts from already maps a model to it, so a database may hold the project's documents there; `undefined` when that is not known.
 */
export function reservedCollectionWhy(
  name: string,
  spaceId: string,
  mappedBefore: boolean | undefined,
): string {
  if (!holdsPrismaRecords(name)) return reservedPrefixWhy(name, spaceId);
  const reserved = `Prisma keeps its own records in the collections ${Object.values(PRISMA_COLLECTION_NAMES).join(', ')}, and the release candidates of Prisma 8 kept them in ${RELEASE_CANDIDATE_COLLECTION_NAME}. A project's own collection never takes one of these names, so that Prisma's collections are never mixed with it. This command has changed none of the project's collections.`;
  const throughMigration = `rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, and not by hand, which would leave the contract signature at a collection that no longer exists; a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand`;
  const byHand = `rename it by hand first, with db.${name}.renameCollection(<new name>)`;
  const remap =
    'map the model to another collection name in the contract, emit the contract, and run the command again';
  if (mappedBefore === true) {
    return `${reserved} The contract the plan starts from already maps a model to collection "${name}", so a database may hold the project's documents there: ${throughMigration}.`;
  }
  if (mappedBefore === false) {
    return `${reserved} The contract the plan starts from maps no model to collection "${name}", so ${remap}. If a database has a collection "${name}" that the application created itself, ${byHand}.`;
  }
  return `${reserved} If the contract a database is at maps a model to collection "${name}", ${throughMigration}. Otherwise, ${remap}; if a database has a collection "${name}" that the application created itself, ${byHand}.`;
}

/** The same for a name that no release uses yet. Its documents can be in any database of the project, so the steps are in the upgrade instructions, and not in an error that sees one database. */
function reservedPrefixWhy(name: string, spaceId: string): string {
  const author =
    spaceId === APP_SPACE_ID
      ? ''
      : ` Only the author of extension "${spaceId}" can change this contract, so ask them for a version that uses another name.`;
  return `Collection names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's, except those that begin with "${SWAP_COLLECTION_PREFIX}", so that a later release can add a collection of its own. This command has changed none of the project's collections.${author} If a database has a collection "${name}" with documents of the project, stop here, and do not run a command that changes the database before you have followed the upgrade instructions at ${APP_UPGRADE_GUIDES_URL}, which say how to rename it and keep the documents.`;
}
