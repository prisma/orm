import { type MigrationPackage, PRISMA_SPACE_ID } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { verifyMigrationHash } from '@internal/migration-tools/hash';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { assertDescriptorSelfConsistency } from '@internal/migration-tools/spaces';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { describe, expect, it } from 'vitest';
import FirstMigration from '../migrations/20261214T1200_create_prisma_collections/migration';
import ops from '../migrations/20261214T1200_create_prisma_collections/ops.json' with {
  type: 'json',
};
import contractJson from '../src/contract.json' with { type: 'json' };
import { deserializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { PRISMA_COLLECTION_NAMES } from '../src/core/prisma-collections';
import { mongoTargetDescriptor } from '../src/exports/control';

function prismaCollectionsSpace() {
  const space = mongoTargetDescriptor.contractSpace;
  if (space === undefined) throw new Error('the MongoDB target carries no contract space');
  return space;
}

/** Within a major version, a migration after the first may only add, and provides no invariant. */
function migrationsThatDoMoreThanAdd(migrations: readonly MigrationPackage[]): readonly string[] {
  return migrations
    .filter((pkg) => pkg.metadata.from !== null)
    .filter(
      (pkg) =>
        pkg.metadata.providedInvariants.length > 0 ||
        pkg.ops.some((op) => op.operationClass !== 'additive'),
    )
    .map((pkg) => pkg.dirName);
}

/** Migrations after the first that change `prisma_config` or `prisma_ledger`, found by either name anywhere in their operations. */
function migrationsThatChangeConfigOrLedger(
  migrations: readonly MigrationPackage[],
): readonly string[] {
  return migrations
    .filter((pkg) => pkg.metadata.from !== null)
    .filter((pkg) =>
      pkg.ops.some((op) => /(?<!\w)prisma_(config|ledger)(?!\w)/.test(JSON.stringify(op))),
    )
    .map((pkg) => pkg.dirName);
}

const contractCollections: Record<
  string,
  { readonly validator: { readonly jsonSchema: Record<string, unknown> } }
> = contractJson.storage.namespaces.__unbound__.entries.collection;

/** The validator the first migration creates `collection` with. */
function createdValidator(collection: string) {
  const create = ops.find((op) => op.id === `_prisma.create-collection.${collection}`);
  return create?.execute?.[0]?.command;
}

describe("the MongoDB target's contract space for Prisma's own collections", () => {
  it('describes the collections prisma_signatures, prisma_config and prisma_ledger', () => {
    expect(Object.keys(contractCollections).sort()).toEqual([
      'prisma_config',
      'prisma_ledger',
      'prisma_signatures',
    ]);
  });

  it('points its head ref at its contract and requires no invariant', () => {
    const space = prismaCollectionsSpace();
    expect(space.headRef).toEqual({ hash: contractJson.storage.storageHash, invariants: [] });
  });

  it('passes the self-consistency check', () => {
    const space = prismaCollectionsSpace();
    expect(() =>
      assertDescriptorSelfConsistency({
        extensionId: PRISMA_SPACE_ID,
        contractJson: space.contractJson,
        headRefHash: space.headRef.hash,
        normalizeStorage: normalizeMongoStorage,
      }),
    ).not.toThrow();
  });

  it('records the hash of each migration over its contents', () => {
    const failures = prismaCollectionsSpace().migrations.filter(
      (pkg) => !verifyMigrationHash(pkg).ok,
    );
    expect(failures.map((pkg) => pkg.dirName)).toEqual([]);
  });

  it('reaches its head from an empty database', () => {
    const space = prismaCollectionsSpace();
    const outcome = findPathWithDecision(
      reconstructGraph(space.migrations),
      EMPTY_CONTRACT_HASH,
      space.headRef.hash,
      { required: new Set(space.headRef.invariants) },
    );
    expect(outcome.kind).toBe('ok');
  });

  it('only adds, and provides no invariant, in every migration after the first', () => {
    expect(prismaCollectionsSpace().migrations[0]?.metadata.from).toBeNull();
    expect(migrationsThatDoMoreThanAdd(prismaCollectionsSpace().migrations)).toEqual([]);
  });

  it('changes neither prisma_config nor prisma_ledger in any migration after the first, which the runner cannot yet resume', () => {
    expect(
      migrationsThatChangeConfigOrLedger(prismaCollectionsSpace().migrations),
      "A migration after the first changes prisma_config or prisma_ledger. A run that stops after it, before the runner writes the _prisma document, makes the next command run the first migration again, which refuses the changed collection. Make the MongoDB runner write the _prisma space's document after each migration of that space first: see ADR 339, section 'MongoDB'.",
    ).toEqual([]);
  });

  it('finds a later migration that changes prisma_config', () => {
    const [first] = prismaCollectionsSpace().migrations;
    if (first === undefined) throw new Error('the space has no migration');
    const later: MigrationPackage = {
      dirName: 'later',
      metadata: { ...first.metadata, from: first.metadata.to },
      ops: [
        { id: 'collection.prisma_config.collMod', label: 'Change', operationClass: 'additive' },
      ],
    };
    expect(migrationsThatChangeConfigOrLedger([first, later])).toEqual(['later']);
  });
});

describe("the first migration of the MongoDB target's _prisma space", () => {
  it('produces from its migration.ts exactly the operations in its ops.json', () => {
    const produced = JSON.parse(JSON.stringify(new FirstMigration().operations));
    expect(produced).toEqual(ops);
  });

  it('reads back from its ops.json', () => {
    expect(deserializeMongoOps(ops, { space: PRISMA_SPACE_ID }).map((op) => op.id)).toEqual(
      ops.map((op) => op.id),
    );
  });

  it("labels its operations in the planner's imperative form, and drops _prisma_migrations after every copy", () => {
    expect(ops.map((op) => op.label)).toEqual([
      'Check that collection "_prisma_migrations" holds only what the release candidates wrote',
      "Check that the collections of Prisma's names are Prisma's",
      'Create collection "prisma_signatures"',
      'Create collection "prisma_config"',
      'Create collection "prisma_ledger"',
      'Move the ledger entries of collection "_prisma_migrations" into "prisma_ledger"',
      'Move the contract signatures of collection "_prisma_migrations" into "prisma_signatures"',
      'Move the policies on the application\'s contract signature in collection "_prisma_migrations" into "prisma_config"',
      'Drop collection "_prisma_migrations"',
    ]);
  });

  it.each(Object.values(PRISMA_COLLECTION_NAMES))(
    'creates %s with the validator the contract derives',
    (collection) => {
      const derived = contractCollections[collection]?.validator.jsonSchema;
      const expected =
        collection === PRISMA_COLLECTION_NAMES.config
          ? { ...derived, properties: { _id: { bsonType: 'int', enum: [1] }, policies: {} } }
          : derived;
      expect(createdValidator(collection)).toMatchObject({
        validator: { $jsonSchema: expected },
        validationLevel: 'strict',
        validationAction: 'error',
      });
    },
  );
});
