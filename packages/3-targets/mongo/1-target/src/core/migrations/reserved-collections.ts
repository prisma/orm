import { asNamespaceId, type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import {
  APP_SPACE_ID,
  isPrismaContractSpace,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import { type MongoContract, mongoModelsOf } from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import type { Advice } from '../mongo-target-errors';
import {
  holdsPrismaRecords,
  isReservedCollectionName,
  PRISMA_COLLECTION_NAMES,
  PRISMA_COLLECTION_PREFIX,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '../prisma-collections';
import { collectionControlOf, plansChangesTo } from './mongo-control-policy';
import { documentCollectionOf } from './mongo-model-coordinates';
import type { MongoPlannerConflict } from './mongo-planner-conflict';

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

interface ReservedCollectionUse {
  /** Whether the contract the plan starts from already maps a model to the collection, so a database may hold the project's documents there; `undefined` when that is not known. */
  readonly mappedBefore: boolean | undefined;
  readonly spaceId: string;
  /** Whether the command plans from a database, as `db init` and `db update` do, and not from a contract. */
  readonly fromDatabase: boolean;
}

/** Why a contract may not map a model to the collection `name`, and what to do instead. */
export function reservedCollectionWhy(name: string, use: ReservedCollectionUse): string {
  if (!holdsPrismaRecords(name)) return prefixWhy(name, use);
  const { mappedBefore } = use;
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

const PREFIX_RESERVED = `Collection names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's, so that a later release can add a collection of its own. This command has changed none of the project's collections.`;

/** `application` tells the application that has to be deployed before writes go on. */
function stopWrites(name: string, application: string): string {
  return `Stop every write to "${name}" until the application ${application} is deployed, because a later write would create the old collection again`;
}

/** What the runner's refusal of a migration to a contract that declares the collection `name` says: the reason, and the steps apart from it, because a thrown error keeps typed steps. The planner's conflicts carry only a `why`, {@link reservedCollectionWhy}. */
export function reservedCollectionRefusal(
  name: string,
  spaceId: string,
): { readonly why: string } & Partial<Advice> {
  if (holdsPrismaRecords(name))
    return {
      why: reservedCollectionWhy(name, { mappedBefore: undefined, spaceId, fromDatabase: true }),
    };
  if (spaceId !== APP_SPACE_ID) {
    const ask = `Ask the author of extension "${spaceId}" for a version that stores its documents in a collection of another name`;
    const stop = stopWrites(name, 'with that version');
    return {
      why: `${PREFIX_RESERVED} The contract is that of extension "${spaceId}", so only its author can change it.`,
      fix: `${ask}. Install that version. ${stop}. Then run contract emit, and run the command again.`,
      nextActions: [
        { kind: 'user-choice', label: ask },
        { kind: 'user-choice', label: 'Install that version' },
        { kind: 'user-choice', label: stop },
        {
          kind: 'run-command',
          label: 'Write its new migration into your project, and then run the command again',
          command: '{bin} contract emit',
        },
      ],
    };
  }
  const map =
    'If the contract source still maps a model to this collection, map it to another collection name';
  const rename = `Plan a migration that renames collection "${name}", if the project has none yet, and apply it. The documents move with the collection`;
  const stop = stopWrites(name, 'that uses the new name');
  const destination =
    'If the command was given an earlier contract as its destination, give it one that has the new name';
  return {
    why: PREFIX_RESERVED,
    fix: `${map}, and run contract emit. ${stop}. ${rename}. ${destination}.`,
    nextActions: [
      { kind: 'edit-file', label: map },
      { kind: 'run-command', label: 'Emit the contract', command: '{bin} contract emit' },
      { kind: 'user-choice', label: stop },
      { kind: 'user-choice', label: rename },
      { kind: 'user-choice', label: destination },
      {
        kind: 'open-url',
        label: 'The upgrade instructions, which have the steps for each database',
        url: APP_UPGRADE_GUIDES_URL,
      },
    ],
  };
}

/** {@link reservedCollectionWhy} for a name that is reserved only for a later release: no release keeps records there, so this one can move the project's documents out of it. */
function prefixWhy(
  name: string,
  { mappedBefore, spaceId, fromDatabase }: ReservedCollectionUse,
): string {
  if (spaceId !== APP_SPACE_ID) {
    return `${PREFIX_RESERVED} The contract is that of extension "${spaceId}": ask its author for a version that stores its documents in a collection of another name. ${stopWrites(name, 'with that version')}.`;
  }
  const map = `map every model stored in "${name}" to one other collection name in the contract source, and run \`prisma contract emit\``;
  if (mappedBefore === false) return `${PREFIX_RESERVED} So ${map}. Then run the command again.`;
  if (!fromDatabase) {
    return `${PREFIX_RESERVED} So ${map}. Then run the command again. If a database already holds documents in "${name}", a migration planned from the contract that database is at renames the collection with them. ${stopWrites(name, 'that uses the new name')}. Only then apply the migration.`;
  }
  return `${PREFIX_RESERVED} So ${map}. If "${name}" holds documents of the project, do not run this command again yet: it can create the new collection empty and leave them behind. ${stopWrites(name, 'that uses the new name')}. Then rename the collection: with \`prisma migration plan\` and \`prisma db migrate\` when Prisma's migrations already change this database, otherwise by hand, with db.getCollection(${JSON.stringify(name)}).renameCollection(<new name>). Then run this command again, and deploy the application.`;
}

interface LeftBehindCollection {
  readonly from: string;
  /** Every collection the destination stores a model of `from` in. */
  readonly to: readonly string[];
  /** Whether the destination also stores a model of another collection in one of `to`. */
  readonly merged: boolean;
}

interface UnreadCollectionsInput {
  readonly spaceId: string;
  /** The contract the database was signed with, or `null` when the command has no copy of it. */
  readonly from: Contract | null;
  readonly to: MongoContract;
  readonly schema: MongoSchemaIR;
  readonly statements: readonly ResolvedMigrationStatement[];
}

/** The unread collections that are not Prisma's own of today, so a project or a later release made them. */
function unknownCollections(schema: MongoSchemaIR): readonly string[] {
  return (schema.unreadCollections ?? []).filter((name) => !holdsPrismaRecords(name));
}

/**
 * The unread collections of the database that certainly hold documents of the project which the plan would leave behind: the starting contract stores a model there, and the plan would create a collection the destination stores such a model in. It would create it empty instead of renaming the old one, which it does not see.
 */
function collectionsLeftBehind({
  from,
  to: destination,
  schema,
  statements,
}: UnreadCollectionsInput): readonly LeftBehindCollection[] {
  const unknown = unknownCollections(schema);
  if (from === null || unknown.length === 0) return [];
  const renamed = new Map(
    statements.flatMap((statement) =>
      statement.kind === 'rename' && statement.entity === 'model'
        ? [[statement.from.model, statement.to.model] as const]
        : [],
    ),
  );
  const models = Object.keys(mongoModelsOf(from.domain, UNBOUND_NAMESPACE_ID));
  const collectionIn = (contract: Contract, model: string) =>
    documentCollectionOf(contract, { namespaceId: asNamespaceId(UNBOUND_NAMESPACE_ID), model });
  const moves = models.flatMap((model) => {
    const source = collectionIn(from, model);
    const target = collectionIn(destination, renamed.get(model) ?? model);
    return source === undefined || target === undefined ? [] : [{ source, target }];
  });
  return unknown.flatMap((collection) => {
    const to = [
      ...new Set(moves.flatMap(({ source, target }) => (source === collection ? [target] : []))),
    ];
    const createsOne = to.some(
      (target) =>
        schema.collection(target) === undefined &&
        plansChangesTo(collectionControlOf(destination, from, target).policy, false),
    );
    const merged = moves.some(({ source, target }) => source !== collection && to.includes(target));
    return createsOne ? [{ from: collection, to, merged }] : [];
  });
}

export function leftBehindRefusals(input: UnreadCollectionsInput): readonly MongoPlannerConflict[] {
  return collectionsLeftBehind(input).map(({ from, to, merged }) => {
    const names = to.map((name) => `"${name}"`).join(', ');
    const [only, ...others] = to;
    const unread = `Collection names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's, so this command does not read collection "${from}"`;
    return only !== undefined && others.length === 0 && !merged
      ? {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary: `Cannot rename collection "${from}" to "${only}": the old name is reserved for Prisma's own collections`,
          why: `${unread} and cannot rename it. It would create "${only}" empty and leave the documents behind. Stop the application's writes to "${from}", rename it yourself with db.getCollection(${JSON.stringify(from)}).renameCollection(${JSON.stringify(only)}), and run this command again.`,
        }
      : {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary: `Cannot move the documents of collection "${from}" to ${names}: the old name is reserved for Prisma's own collections`,
          why: `${unread} and cannot move its documents. It would leave them behind. Do not rename the collection: ${others.length > 0 ? 'the contract now stores its models in different collections' : `the contract now stores models of other collections in ${names} too`}, so a rename would not put every document where its model reads it. Stop the application's writes to "${from}", copy each model's documents into its new collection yourself, drop "${from}" when you have checked them, and run this command again. The upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say how.`,
        };
  });
}

/**
 * A warning for each unread collection of the database, when the plan creates a collection or the contract changed: only then can the project have stopped storing documents in it. The plan cannot tell a collection of the project from one a later release of Prisma made, so the text does not say to rename it.
 */
export function unreadCollectionWarnings(
  input: UnreadCollectionsInput,
): readonly MongoPlannerConflict[] {
  const { spaceId, from, to, schema } = input;
  const unknown = unknownCollections(schema);
  if (spaceId !== APP_SPACE_ID || unknown.length === 0) return [];
  const createsCollection = Object.values(to.storage.namespaces)
    .flatMap(({ entries }) => Object.keys(entries.collection ?? {}))
    .some((collection) => schema.collection(collection) === undefined);
  const contractChanged = from !== null && from.storage.storageHash !== to.storage.storageHash;
  if (!createsCollection && !contractChanged) return [];
  return unknown.map((collection) => ({
    kind: 'MIGRATION.COLLECTION_NOT_READ',
    summary: `Collection "${collection}" is not read, because names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's`,
    why: `A later release of Prisma may have made it for its own records: then leave it alone. But if an earlier version of this project's contract stored a model in "${collection}", its documents are still there and no model reads them now. The upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say how to move them.`,
  }));
}
