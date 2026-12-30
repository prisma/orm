import type { Contract } from '@internal/contract/types';
import { APP_SPACE_ID, isPrismaContractSpace } from '@internal/framework-components/control';
import type { NextAction } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import type { Advice } from '../mongo-target-errors';
import {
  holdsPrismaRecords,
  holdsPrismaRecordsToday,
  isReservedCollectionName,
  PRISMA_COLLECTION_NAMES,
  PRISMA_COLLECTION_PREFIX,
  RELEASE_CANDIDATE_COLLECTION_NAME,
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

/** Whether `contract` declares `collection` as a time-series collection, which Prisma does not rename. */
function isTimeSeries(contract: Contract, collection: string): boolean {
  return Object.values(contract.storage.namespaces).some(({ entries }) => {
    const declared: unknown = entries['collection']?.[collection];
    const options: unknown =
      typeof declared === 'object' && declared !== null
        ? Reflect.get(declared, 'options')
        : undefined;
    return (
      typeof options === 'object' &&
      options !== null &&
      Reflect.get(options, 'timeseries') !== undefined
    );
  });
}

interface ReservedCollectionUse {
  /** Whether the contract the plan starts from already maps a model to the collection, so a database may hold the project's documents there; `undefined` when that is not known. */
  readonly mappedBefore: boolean | undefined;
  readonly spaceId: string;
  /** The contract that declares the collection. */
  readonly contract: Contract;
  /** Whether the command plans from a database, as `db init` and `db update` do, and not from a contract. */
  readonly fromDatabase: boolean;
}

/** Why a contract may not map a model to the collection `name`, and what to do instead. */
export function reservedCollectionWhy(name: string, use: ReservedCollectionUse): string {
  const { mappedBefore, spaceId } = use;
  if (spaceId !== APP_SPACE_ID) {
    return holdsPrismaRecords(name)
      ? `${RECORDS_RESERVED} ${extensionText(spaceId)} ${askAuthor(spaceId)}. ${stopWrites(name, 'with that version')}. ${runWithEarlierRelease(name)}.`
      : `${PREFIX_RESERVED} ${extensionText(spaceId)} ${askAuthor(spaceId)}. ${stopWrites(name, 'with that version')}. ${isTimeSeries(use.contract, name) ? `${moveExtensionTimeSeriesByHand(name)}, ${AS_THE_INSTRUCTIONS_SAY}. ${runExtension(name)}` : RUN_EXTENSION}.`;
  }
  if (!holdsPrismaRecords(name)) return prefixWhy(name, use);
  const renamedByHand = holdsPrismaRecordsToday(name)
    ? ''
    : '; a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand';
  const throughMigration = `stop every write to "${name}" until the application that uses the new name is deployed, because a later write would create the old collection again; then rename the collection through a migration planned and run with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, and not by hand, which would leave the contract signature at a collection that no longer exists${renamedByHand}`;
  const byHand = holdsPrismaRecordsToday(name)
    ? `find out first whether this release has already started on that database: it has if the validator of its collection "${PRISMA_COLLECTION_NAMES.signatures}" declares storageHash and profileHash. If it has, "${name}" there is Prisma's, so leave it as it is. Otherwise rename it by hand, with db.${name}.renameCollection(<new name>)`
    : `rename it by hand first, with db.${name}.renameCollection(<new name>)`;
  const remap =
    'map the model to another collection name in the contract, emit the contract, and run the command again';
  if (mappedBefore === true) {
    return `${RECORDS_RESERVED} The contract the plan starts from already maps a model to collection "${name}", so a database may hold the project's documents there: ${throughMigration}.`;
  }
  if (mappedBefore === false) {
    return `${RECORDS_RESERVED} The contract the plan starts from maps no model to collection "${name}", so ${remap}. If a database has a collection "${name}" that the application created itself, ${byHand}.`;
  }
  return `${RECORDS_RESERVED} If the contract a database is at maps a model to collection "${name}", ${throughMigration}. Otherwise, ${remap}. If a database has a collection "${name}" that the application created itself, ${byHand}.`;
}

const UNCHANGED = "This command has changed none of the project's collections.";

const RECORDS_RESERVED = `Prisma keeps its own records in the collections ${Object.values(PRISMA_COLLECTION_NAMES).join(', ')}, and the release candidates of Prisma 8 kept them in ${RELEASE_CANDIDATE_COLLECTION_NAME}. A project's own collection never takes one of these names, so that Prisma's collections are never mixed with it. ${UNCHANGED}`;

const PREFIX_RESERVED = `Collection names that begin with "${PRISMA_COLLECTION_PREFIX}" are Prisma's, so that a later release can add a collection of its own. ${UNCHANGED}`;

function extensionText(spaceId: string): string {
  return `The contract is that of extension "${spaceId}", so only its author can change it.`;
}

function askAuthor(spaceId: string): string {
  return `Ask the author of extension "${spaceId}" for a version that stores its documents in a collection of another name`;
}

/** `db init` runs only additive operations, and the new version's migration moves the documents. */
const NOT_WITH_DB_INIT = 'and not with db init, which refuses it because it only adds';
const RUN_EXTENSION = `Once that version is installed, run its migration with db update or db migrate, ${NOT_WITH_DB_INIT}`;

/** For a time-series collection: after the installation nothing stops the migration, and it may drop the old collection. */
function runExtension(name: string): string {
  return `Once the documents of "${name}" are in the new collection and that version is installed, run its migration with db update or db migrate`;
}

/** This release refuses every operation of an extension on the collections that hold Prisma's records, so it cannot run the migration that moves the extension's documents out of one. */
function runWithEarlierRelease(name: string): string {
  return `If a database holds the extension's documents in "${name}", run the migration of that version with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, because this release refuses it`;
}

/** `application` tells the application that has to be deployed before writes go on. */
function stopWrites(name: string, application: string): string {
  return `Stop every write to "${name}" until the application ${application} is deployed, because a later write would create the old collection again`;
}

function renameByHand(name: string): string {
  return `by hand, with db.getCollection(${JSON.stringify(name)}).renameCollection(<new name>)`;
}

const AS_THE_INSTRUCTIONS_SAY = `as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say`;

function moveTimeSeriesByHand(name: string): string {
  return `"${name}" is a time-series collection, which Prisma does not rename. If it holds documents, move them by hand before you run a command that changes the database`;
}

function moveExtensionTimeSeriesByHand(name: string): string {
  return `"${name}" is a time-series collection, which Prisma does not rename. If it holds documents, move them by hand before you install that version, into a collection with the name and the options that its author gives for it`;
}

const UPGRADE_INSTRUCTIONS: NextAction = {
  kind: 'open-url',
  label: 'The upgrade instructions have the steps for each database',
  url: APP_UPGRADE_GUIDES_URL,
};

/** The runner does not know the flags of the command that ran it. */
const SAME_CONFIG = 'Add the --config of this command if it had one';
const SAME_DATABASE = 'with the same --db and --config as this command';

function emitOnce(changed: string): NextAction {
  return {
    kind: 'run-command',
    label: `Once ${changed}, emit the contract. ${SAME_CONFIG}`,
    command: '{bin} contract emit',
  };
}

const step = (label: string): NextAction => ({ kind: 'user-choice', label });

function stopWritesOnceThereIsAVersion(name: string): string {
  return `Once there is such a version, and before you install it, stop every write to "${name}" until the application with that version is deployed, because a later write would create the old collection again`;
}

/** The steps of an extension whose contract declares the collection `name`, which only its author can rename. */
function extensionSteps(name: string, spaceId: string, contract: Contract): readonly NextAction[] {
  const ask = step(askAuthor(spaceId));
  if (holdsPrismaRecords(name)) {
    return [
      ask,
      step(stopWritesOnceThereIsAVersion(name)),
      step(
        `Once there is such a version and nothing writes to "${name}", and if a database holds the extension's documents there, run the migration of that version with the Prisma release the project used before, because this release refuses it`,
      ),
      UPGRADE_INSTRUCTIONS,
    ];
  }
  const timeSeries = isTimeSeries(contract, name);
  return [
    ask,
    step(stopWritesOnceThereIsAVersion(name)),
    ...(timeSeries ? [step(moveExtensionTimeSeriesByHand(name)), UPGRADE_INSTRUCTIONS] : []),
    emitOnce('that version is installed, so that its new migration is written into your project'),
    step(
      `Once ${timeSeries ? `the documents of "${name}" are in the new collection, ` : ''}its new migration is in your project and nothing writes to "${name}", run it with db update or db migrate, ${SAME_DATABASE}${timeSeries ? '' : `, ${NOT_WITH_DB_INIT}`}`,
    ),
  ];
}

/** The steps for a name that holds Prisma's records today. The runner does not know whether a database's contract maps a model to it, which decides how it is renamed. By the time it refuses, Prisma has set up today's collections in the database, so one of those names is Prisma's there and no step renames it by hand. */
function recordsNameSteps(name: string): readonly NextAction[] {
  return [
    step(
      `If the contract a database is at maps a model to collection "${name}", stop every write to it until the application that uses the new name is deployed, because a later write would create the old collection again`,
    ),
    step(
      `If the contract a database is at maps a model to collection "${name}", and once nothing writes to it, rename the collection through a migration that you plan and run with the Prisma release the project used before. Do not rename it by hand, which would leave the contract signature at a collection that no longer exists`,
    ),
    UPGRADE_INSTRUCTIONS,
    {
      kind: 'edit-file',
      label: `If no database is at such a contract, map every model stored in "${name}" to another collection name in the contract source`,
    },
    emitOnce(`no model is stored in "${name}" in the contract source`),
    ...(holdsPrismaRecordsToday(name)
      ? []
      : [
          step(
            `If a database has a collection "${name}" that the application created itself, and no contract signature of a contract that maps a model to it, rename the collection ${renameByHand(name)}, before you run this command again`,
          ),
        ]),
  ];
}

/** The steps for a name of the application's that is reserved only for a later release. */
function prefixSteps(name: string, contract: Contract): readonly NextAction[] {
  const mapped = `no model is stored in "${name}" in the contract source`;
  return [
    {
      kind: 'edit-file',
      label: `If the contract source still stores a model in "${name}", map every such model to one other collection name`,
    },
    emitOnce(mapped),
    step(stopWrites(name, 'that uses the new name')),
    ...(isTimeSeries(contract, name)
      ? [
          step(moveTimeSeriesByHand(name)),
          UPGRADE_INSTRUCTIONS,
          {
            kind: 'run-command' as const,
            label: `Once the documents are in the new collection and the emitted contract has its name, plan a migration to that contract, if the project uses migrations and has none for it yet. ${SAME_CONFIG}`,
            command: '{bin} migration plan --name <name>',
          },
          step(
            `Once the documents are in the new collection, and that migration is planned if the project uses migrations, run it with db migrate, or otherwise run db update, ${SAME_DATABASE}`,
          ),
        ]
      : [
          {
            kind: 'run-command' as const,
            label: `Once the emitted contract has the new name, plan a migration that renames collection "${name}", if the project has none yet. ${SAME_CONFIG}`,
            command: '{bin} migration plan --name <name>',
          },
          step(
            `Once that migration is planned and nothing writes to "${name}", run it with db migrate, ${SAME_DATABASE}. The documents move with the collection`,
          ),
        ]),
    step(
      'If the command was given an earlier contract as its destination, give it one that has the new name',
    ),
    ...(isTimeSeries(contract, name) ? [] : [UPGRADE_INSTRUCTIONS]),
  ];
}

function adviceOf(steps: readonly NextAction[]): Advice {
  return {
    fix: steps
      .map(({ label, command, url }) => {
        const target = command === undefined ? url : `\`${command}\``;
        return target === undefined ? `${label}.` : `${label}: ${target}.`;
      })
      .join(' '),
    nextActions: steps,
  };
}

/** What the runner's refusal of a migration to a contract that declares the collection `name` says: the reason, and the steps apart from it, because a thrown error keeps typed steps. The planner's conflicts carry only a `why`, {@link reservedCollectionWhy}. */
export function reservedCollectionRefusal(
  name: string,
  spaceId: string,
  contract: Contract,
): { readonly why: string } & Advice {
  const reserved = holdsPrismaRecords(name) ? RECORDS_RESERVED : PREFIX_RESERVED;
  if (spaceId !== APP_SPACE_ID) {
    return {
      why: `${reserved} ${extensionText(spaceId)}`,
      ...adviceOf(extensionSteps(name, spaceId, contract)),
    };
  }
  return {
    why: reserved,
    ...adviceOf(holdsPrismaRecords(name) ? recordsNameSteps(name) : prefixSteps(name, contract)),
  };
}

/** {@link reservedCollectionWhy} for a name of the application's that is reserved only for a later release: no release keeps records there, so this one can move the project's documents out of it. */
function prefixWhy(
  name: string,
  { mappedBefore, contract, fromDatabase }: ReservedCollectionUse,
): string {
  const map = `map every model stored in "${name}" to one other collection name in the contract source, and run \`prisma contract emit\``;
  if (mappedBefore === false) return `${PREFIX_RESERVED} So ${map}. Then run the command again.`;
  const stop = stopWrites(name, 'that uses the new name');
  if (isTimeSeries(contract, name)) {
    return `${PREFIX_RESERVED} So ${map}. ${stop}. ${moveTimeSeriesByHand(name)}, ${AS_THE_INSTRUCTIONS_SAY}.`;
  }
  if (!fromDatabase) {
    return `${PREFIX_RESERVED} So ${map}. Then run the command again. For a database that holds documents in "${name}": ${stop}. If the database is at a contract that declares "${name}", a migration planned from that contract renames the collection with its documents. If Prisma's migrations have not changed the database yet, rename the collection ${renameByHand(name)}, and then sign the database with \`prisma db sign\`, and with \`--no-advance-ref\` unless it is your development database or the project has neither migrations nor a \`db\` ref yet.`;
  }
  return `${PREFIX_RESERVED} So ${map}. If "${name}" holds documents of the project, do not run this command again yet: without a copy of the contract the database was signed with, it does not see that the collection has a new name. It then creates the new one empty and plans to drop the old one with its documents. ${stop}. Then rename the collection: with \`prisma migration plan\` and \`prisma db migrate\` when Prisma's migrations already change this database, otherwise ${renameByHand(name)}. Then run this command again, and deploy the application.`;
}
