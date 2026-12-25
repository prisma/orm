import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import {
  APP_SPACE_ID,
  isPrismaContractSpace,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { collectionOfModel, mongoModelsOf } from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import {
  holdsPrismaRecords,
  isReservedCollectionName,
  PRISMA_COLLECTION_NAMES,
  PRISMA_COLLECTION_PREFIX,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '../prisma-collections';
import { entityNamesDeclaredBy } from './scope-verify-result';

/**
 * The collections of a contract space other than `_prisma` that take a name reserved for Prisma's own collections. Only the `_prisma` space's contract may declare them, so Prisma's collections are never mixed with a project's own.
 */
export function reservedCollectionUses(spaceId: string, contract: Contract): readonly string[] {
  if (isPrismaContractSpace(spaceId)) return [];
  return [...entityNamesDeclaredBy([contract])].filter(isReservedCollectionName);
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
  mappedBefore: boolean | undefined,
  spaceId: string,
): string {
  if (!holdsPrismaRecords(name)) return prefixWhy(name, mappedBefore, spaceId);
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

/** {@link reservedCollectionWhy} for a name that is reserved only for a later release: no release keeps records there, so this one can move the project's documents out of it. */
function prefixWhy(name: string, mappedBefore: boolean | undefined, spaceId: string): string {
  const reserved = `Collection names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's, so that a later release can add a collection of its own without meeting one of a project. This command has changed none of the project's collections.`;
  if (spaceId !== APP_SPACE_ID) {
    return `${reserved} The contract is that of extension "${spaceId}": ask its author for a version that stores its documents in a collection of another name.`;
  }
  const remap =
    'map the model to another collection name in the contract source, run `prisma contract emit`, and run the command again';
  return mappedBefore === false
    ? `${reserved} So ${remap}.`
    : `${reserved} So ${remap}. If a database already holds documents in "${name}", \`prisma migration plan\` and \`prisma db migrate\` rename the collection with them, and \`prisma db update\` says how to rename it by hand first.`;
}

export interface LeftBehindCollection {
  readonly from: string;
  readonly to: string;
}

/**
 * The collections with a reserved name whose documents a plan from a database would leave behind: the starting contract stores a model there, the destination stores it in another collection, and the database has none of those yet. Introspection does not show the plan the old collection, so it would create the new one empty instead of renaming the old one.
 */
export function collectionsLeftBehind(options: {
  readonly spaceId: string;
  readonly from: Contract | null;
  readonly to: Contract;
  readonly schema: MongoSchemaIR;
  readonly statements: readonly ResolvedMigrationStatement[];
}): readonly LeftBehindCollection[] {
  const { from, to, schema } = options;
  if (from === null || !schema.fromDatabase) return [];
  const renamed = new Map(
    options.statements.flatMap((statement) =>
      statement.kind === 'rename' && statement.entity === 'model'
        ? [[statement.from.model, statement.to.model] as const]
        : [],
    ),
  );
  const models = Object.keys(mongoModelsOf(from.domain, UNBOUND_NAMESPACE_ID));
  const collectionIn = (contract: Contract, model: string) =>
    collectionOfModel(contract.domain, { namespaceId: UNBOUND_NAMESPACE_ID, model });
  return reservedCollectionUses(options.spaceId, from).flatMap((collection) => {
    const targets = models
      .filter((model) => collectionIn(from, model) === collection)
      .flatMap((model) => collectionIn(to, renamed.get(model) ?? model) ?? []);
    const [first] = targets;
    return first === undefined || targets.some((target) => schema.collection(target) !== undefined)
      ? []
      : [{ from: collection, to: first }];
  });
}

export function leftBehindWhy({ from, to }: LeftBehindCollection): string {
  return `Collection names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's, so this command does not read collection "${from}" and cannot rename it. It would create "${to}" empty and leave the documents behind. Stop the application's writes to "${from}", rename it yourself with db.getCollection("${from}").renameCollection("${to}"), and run this command again.`;
}
