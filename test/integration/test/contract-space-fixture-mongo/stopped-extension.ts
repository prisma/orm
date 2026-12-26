/** The versions of one extension whose stored migrations the tests of a stopped migration use. */
import { computeStorageHash } from '@internal/contract/hashing';
import { coreHash, profileHash } from '@internal/contract/types';
import type { MongoControlExtensionDescriptor } from '@internal/family-mongo/control';
import type { MigrationPackage } from '@internal/framework-components/control';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import type { MongoContract } from '@internal/mongo-contract';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import type {
  AnyMongoMigrationOperation,
  MongoDmlOperation,
} from '@internal/mongo-query-ast/control';
import {
  createCollection,
  createIndex,
  dataTransform,
  dropCollection,
  fillField,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
} from '@internal/target-mongo/migration';

type Collections = NonNullable<
  MongoContract['storage']['namespaces'][string]['entries']['collection']
>;

function contractOf(collection: Collections): MongoContract & { readonly formatVersion: 1 } {
  const body = {
    namespaces: {
      unbound: {
        id: 'unbound' as const,
        kind: 'mongo-namespace' as const,
        entries: { collection },
      },
    },
  };
  return {
    formatVersion: 1,
    target: 'mongo',
    targetFamily: 'mongo',
    roots: {},
    domain: { namespaces: { unbound: { models: {} } } },
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    profileHash: profileHash('stopping-extension-profile'),
    storage: {
      ...body,
      storageHash: coreHash(
        computeStorageHash({ storage: body, normalizeStorage: normalizeMongoStorage }),
      ),
    },
  };
}

function migrationOf(
  dirName: string,
  from: MongoContract | null,
  to: MongoContract,
  operations: readonly AnyMongoMigrationOperation[],
): MigrationPackage {
  const ops = JSON.parse(JSON.stringify(operations));
  const metadata = {
    from: from === null ? null : String(from.storage.storageHash),
    to: String(to.storage.storageHash),
    providedInvariants: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  return {
    dirName,
    metadata: { ...metadata, migrationHash: computeMigrationHash(metadata, ops) },
    ops,
  };
}

function versionOf(
  contractJson: MongoContract,
  migrations: readonly MigrationPackage[],
): MongoControlExtensionDescriptor {
  return {
    kind: 'extension',
    id: 'audit',
    familyId: 'mongo',
    targetId: 'mongo',
    version: '0.0.1',
    contractSpace: {
      contractJson,
      migrations,
      headRef: { hash: String(contractJson.storage.storageHash), invariants: [] },
    },
    create: () => ({ familyId: 'mongo', targetId: 'mongo' }),
  };
}

const plain = { kind: 'mongo-collection' as const };
const N_UNIQUE = {
  kind: 'mongo-index',
  name: 'n_unique',
  keys: [{ field: 'n', direction: 1 }],
  unique: true,
};
const uniqueIndex = (collection: string) =>
  createIndex(collection, [{ field: 'n', direction: 1 }], { name: 'n_unique', unique: true });

const two = contractOf({ audit_meta: plain, events: plain } as Collections);
const three = contractOf({ audit_meta: plain, events: plain, audit_more: plain } as Collections);
const others = contractOf({ events: plain, audit_more: plain } as Collections);
const capped = contractOf({
  audit_meta: plain,
  events: { ...plain, options: { kind: 'mongo-collection-options', capped: { size: 4096 } } },
} as Collections);
const entries = contractOf({ entries: plain } as Collections);
const indexed = contractOf({ entries: { ...plain, indexes: [N_UNIQUE] } } as Collections);

const CREATE_TWO = [createCollection('audit_meta'), createCollection('events')];
const createTwo = migrationOf('20260101T0000_create', null, two, CREATE_TWO);
const createEntries = migrationOf('20260101T0000_create', null, entries, [
  createCollection('entries'),
]);
/** A change of documents that `db update` may run, because it doesn't have the class of a data transform. */
const asWidening = (operation: MongoDmlOperation): MongoDmlOperation => ({
  ...operation,
  operationClass: 'widening',
});
const COPY = dataTransform('copy entries', {
  run: () => rawAggregate('entries', [{ $set: { copied: true } }, { $out: 'entries_new' }]),
});
const change = (dirName: string, operations: readonly AnyMongoMigrationOperation[]) =>
  versionOf(indexed, [createEntries, migrationOf(dirName, entries, indexed, operations)]);
const SWAP = [
  dropCollection('entries'),
  uniqueIndex('entries_new'),
  renameCollection('entries_new', 'entries'),
];

export const extensionVersions = {
  createsTwo: versionOf(two, [createTwo]),
  createsTwoAndAnother: versionOf(three, [
    createTwo,
    migrationOf('20260102T0000_more', two, three, [createCollection('audit_more')]),
  ]),
  createsThreeInstead: versionOf(three, [
    migrationOf('20260103T0000_all', null, three, [createCollection('audit_more'), ...CREATE_TWO]),
  ]),
  createsOthersInstead: versionOf(others, [
    migrationOf('20260103T0000_all', null, others, [
      createCollection('audit_more'),
      createCollection('events'),
    ]),
  ]),
  createsCapped: versionOf(capped, [
    migrationOf('20260101T0000_create', null, capped, [
      createCollection('audit_meta'),
      createCollection('events', { capped: true, size: 4096 }),
    ]),
  ]),
  leavesScratch: versionOf(two, [
    migrationOf('20260101T0000_create', null, two, [createCollection('scratch'), ...CREATE_TWO]),
  ]),
  leavesTimeSeries: versionOf(two, [
    migrationOf('20260101T0000_create', null, two, [
      createCollection('readings', { timeseries: { timeField: 'at' } }),
      ...CREATE_TWO,
    ]),
  ]),
  transformsLast: versionOf(two, [
    migrationOf('20260101T0000_create', null, two, [
      ...CREATE_TWO,
      dataTransform('stamp', {
        check: { source: () => rawAggregate('events', [{ $match: { at: null } }]) },
        run: () => rawUpdateMany('events', { at: null }, { $set: { at: 1 } }),
      }),
    ]),
  ]),
  uncheckedFirst: versionOf(two, [
    migrationOf('20260101T0000_create', null, two, [
      createCollection('audit_meta'),
      asWidening(
        dataTransform('count', {
          run: () => rawUpdateMany('audit_meta', {}, { $inc: { runs: 1 } }),
        }),
      ),
      createCollection('events'),
    ]),
  ]),
  entries: versionOf(entries, [createEntries]),
  setsAside: change('20260102T0000_aside', [
    renameCollection('entries', 'entries_aside'),
    uniqueIndex('entries_aside'),
    renameCollection('entries_aside', 'entries'),
  ]),
  fills: change('20260102T0000_fill', [
    fillField({ collection: 'entries', field: 'qty', value: 1 }),
    uniqueIndex('entries'),
  ]),
  copies: change('20260102T0000_copy', [COPY, ...SWAP]),
  copiesAsWidening: change('20260102T0000_copy', [asWidening(COPY), ...SWAP]),
  replacesEntries: versionOf(two, [
    createEntries,
    migrationOf('20260102T0000_replace', entries, two, [...CREATE_TWO, dropCollection('entries')]),
  ]),
};
