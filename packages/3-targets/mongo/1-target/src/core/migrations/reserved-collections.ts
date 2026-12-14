import type { Contract } from '@internal/contract/types';
import { isPrismaSpace } from '@internal/framework-components/control';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import {
  isReservedCollectionName,
  PRISMA_COLLECTION_NAMES,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '../prisma-collections';
import { entityNamesDeclaredBy } from './scope-verify-result';

/**
 * The collections of a contract space other than `_prisma` that take a name Prisma keeps its own records in, or the release candidates of Prisma 8 kept them in. Only the `_prisma` space's contract may declare them, so Prisma's collections are never mixed with a project's own.
 */
export function reservedCollectionUses(spaceId: string, contract: Contract): readonly string[] {
  if (isPrismaSpace(spaceId)) return [];
  return [...entityNamesDeclaredBy([contract])].filter(isReservedCollectionName);
}

export function reservedCollectionSummary(collection: string): string {
  return `Collection "${collection}" of this contract takes a name reserved for Prisma's own collections.`;
}

export const RESERVED_COLLECTION_WHY = `Prisma keeps its own records in the collections ${Object.values(PRISMA_COLLECTION_NAMES).join(', ')}, and the release candidates of Prisma 8 kept them in ${RELEASE_CANDIDATE_COLLECTION_NAME}. A project's own collection never takes one of these names, so that Prisma's collections are never mixed with it. This command has changed none of the project's collections. If a database already has a collection of that name holding the project's documents, rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, and not by hand, which would leave the contract signature at a collection that no longer exists. Otherwise, map the model to another collection name in the contract, emit the contract, and run the command again.`;
