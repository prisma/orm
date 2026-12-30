import { readFileSync } from 'node:fs';
import {
  type MigrationPackage,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { findPathWithDecision, reconstructGraph } from '@internal/migration-tools/migration-graph';
import { verifyMigrationHash } from '@internal/migration-tools/migration-reading';
import { assertDescriptorSelfConsistency } from '@internal/migration-tools/spaces';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { describe, expect, it } from 'vitest';
import FirstMigration from '../migrations/20261214T1200_create_prisma_collections/migration';
import ops from '../migrations/20261214T1200_create_prisma_collections/ops.json' with {
  type: 'json',
};
import contractJson from '../src/contract.json' with { type: 'json' };
import { deserializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import {
  holdsPrismaRecords,
  isPrismaCollection,
  PRISMA_COLLECTION_MARK,
  PRISMA_COLLECTION_NAMES,
} from '../src/core/prisma-collections';
import { mongoTargetDescriptor } from '../src/exports/control';

function prismaCollectionsSpace() {
  const space = mongoTargetDescriptor.contractSpace;
  if (space === undefined) throw new Error('the MongoDB target carries no contract space');
  return space;
}

interface SpaceCollection {
  readonly validator?: {
    readonly jsonSchema: {
      readonly properties?: Readonly<Record<string, unknown>>;
      readonly required?: readonly string[];
      readonly [key: string]: unknown;
    };
    readonly [key: string]: unknown;
  };
  readonly indexes?: readonly unknown[];
  readonly [key: string]: unknown;
}

type SpaceCollections = Readonly<Record<string, SpaceCollection>>;

function collectionsOf(contract: unknown): SpaceCollections {
  return (
    contract as {
      storage: { namespaces: { unbound: { entries: { collection: SpaceCollections } } } };
    }
  ).storage.namespaces.unbound.entries.collection;
}

/** The kinds of command a migration of the space after the first may run: a `collMod` that changes a validator, and an index's creation. It may also create a collection the space didn't have. */
const LATER_COMMAND_KINDS = new Set(['collMod', 'createIndex']);

/** Whether the validator a command sets lists the mark among the properties every document must have. */
function requiresMark(validator: unknown): boolean {
  const schema = (validator as { readonly $jsonSchema?: { readonly required?: readonly string[] } })
    ?.$jsonSchema;
  return schema?.required?.includes(PRISMA_COLLECTION_MARK) ?? false;
}

/**
 * What a migration of the space after the first does beyond what Prisma 8 allows within the major: it may add indexes, and add properties to a collection's validator that no document must hold, since an earlier release still writes documents without them; and it may add a collection that the releases before it leave alone. It changes nothing else, and runs no data operation and provides no invariant.
 */
function beyondAdditions(
  start: SpaceCollections,
  end: SpaceCollections,
  pkg: MigrationPackage,
): readonly string[] {
  const problems: string[] = [];
  const created = new Set<string>();
  if (pkg.metadata.providedInvariants.length > 0) problems.push('provides an invariant');
  for (const op of pkg.ops) {
    const steps = (
      op as {
        readonly execute?: readonly {
          readonly command: {
            readonly kind: string;
            readonly collection?: string;
            readonly validator?: unknown;
          };
        }[];
      }
    ).execute;
    if (steps === undefined) {
      problems.push(`${op.id} is a data operation`);
      continue;
    }
    for (const { command } of steps) {
      const { kind, collection, validator } = command;
      const isNew = collection !== undefined && start[collection] === undefined;
      const creates = kind === 'createCollection' && isNew;
      if (!creates && !LATER_COMMAND_KINDS.has(kind)) problems.push(`${op.id} runs ${kind}`);
      const mustHaveMark =
        creates || (validator !== undefined && !holdsPrismaRecords(collection ?? ''));
      if (mustHaveMark && !isPrismaCollection({ name: collection, options: { validator } })) {
        problems.push(`${op.id} gives ${collection} a validator without the mark`);
      }
      if (requiresMark(validator)) {
        problems.push(
          `${op.id} requires ${PRISMA_COLLECTION_MARK} in the documents of ${collection}`,
        );
      }
      if (creates) created.add(collection);
    }
  }
  for (const [name, { validator }] of Object.entries(end)) {
    if (start[name] !== undefined) continue;
    if (!created.has(name)) problems.push(`has no operation that creates ${name}`);
    const listed = { name, options: { validator: { $jsonSchema: validator?.jsonSchema } } };
    if (!isPrismaCollection(listed)) {
      problems.push(`adds collection ${name}, which the releases before it would drop`);
    }
    if (validator?.jsonSchema.required?.includes(PRISMA_COLLECTION_MARK)) {
      problems.push(`requires ${PRISMA_COLLECTION_MARK} in the documents of ${name}`);
    }
  }
  for (const [name, before] of Object.entries(start)) {
    const after = end[name];
    if (after === undefined) {
      problems.push(`removes collection ${name}`);
      continue;
    }
    const { validator: beforeValidator, indexes: beforeIndexes = [], ...beforeRest } = before;
    const { validator: afterValidator, indexes: afterIndexes = [], ...afterRest } = after;
    if (JSON.stringify(beforeRest) !== JSON.stringify(afterRest)) {
      problems.push(`changes the options of ${name}`);
    }
    for (const index of beforeIndexes) {
      if (!afterIndexes.some((each) => JSON.stringify(each) === JSON.stringify(index))) {
        problems.push(`changes or removes an index of ${name}`);
      }
    }
    const { jsonSchema: beforeSchema, ...beforeSettings } = beforeValidator ?? { jsonSchema: {} };
    const { jsonSchema: afterSchema, ...afterSettings } = afterValidator ?? { jsonSchema: {} };
    const {
      properties: beforeProperties = {},
      required: beforeRequired = [],
      ...beforeShape
    } = beforeSchema;
    const {
      properties: afterProperties = {},
      required: afterRequired = [],
      ...afterShape
    } = afterSchema;
    if (
      JSON.stringify(beforeSettings) !== JSON.stringify(afterSettings) ||
      JSON.stringify(beforeShape) !== JSON.stringify(afterShape) ||
      JSON.stringify(beforeRequired) !== JSON.stringify(afterRequired)
    ) {
      problems.push(`changes the validator of ${name} other than by adding optional properties`);
    }
    for (const [property, schema] of Object.entries(beforeProperties)) {
      if (JSON.stringify(afterProperties[property]) !== JSON.stringify(schema)) {
        problems.push(`changes or removes property ${property} of ${name}`);
      }
    }
  }
  return problems;
}

function snapshotCollections(hash: string): SpaceCollections {
  return collectionsOf(
    JSON.parse(
      readFileSync(
        new URL(`../migrations/snapshots/${hash}/contract.json`, import.meta.url),
        'utf8',
      ),
    ),
  );
}

/** Each migration after the first, with what it does beyond what Prisma 8 allows within the major. */
function migrationsBeyondAdditions(migrations: readonly MigrationPackage[]) {
  return migrations
    .filter((pkg) => pkg.metadata.from !== null)
    .map((pkg) => ({
      dirName: pkg.dirName,
      problems: beyondAdditions(
        snapshotCollections(pkg.metadata.from ?? ''),
        snapshotCollections(pkg.metadata.to),
        pkg,
      ),
    }))
    .filter(({ problems }) => problems.length > 0);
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
> = contractJson.storage.namespaces.unbound.entries.collection;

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
        extensionId: PRISMA_CONTRACT_SPACE_ID,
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

  it('only adds indexes, optional properties and marked collections in every migration after the first', () => {
    expect(prismaCollectionsSpace().migrations[0]?.metadata.from).toBeNull();
    expect(migrationsBeyondAdditions(prismaCollectionsSpace().migrations)).toEqual([]);
  });

  describe('what a migration after the first may do', () => {
    const start = collectionsOf(contractJson);
    const signatures = start['prisma_signatures'] as SpaceCollection;
    const [first] = prismaCollectionsSpace().migrations;
    const later = (
      ops: readonly MigrationPackage['ops'][number][],
      providedInvariants: readonly string[] = [],
    ): MigrationPackage => {
      if (first === undefined) throw new Error('the space has no migration');
      return {
        dirName: 'later',
        metadata: { ...first.metadata, from: first.metadata.to, providedInvariants },
        ops,
      };
    };
    const ddl = (kind: string) =>
      ({
        id: `op.${kind}`,
        label: kind,
        operationClass: 'widening',
        precheck: [],
        execute: [{ description: kind, command: { kind } }],
        postcheck: [],
      }) as unknown as MigrationPackage['ops'][number];
    const withSignatures = (changed: SpaceCollection): SpaceCollections => ({
      ...start,
      prisma_signatures: changed,
    });
    const schema = signatures.validator?.jsonSchema ?? {};
    const optionalProperty = withSignatures({
      ...signatures,
      validator: {
        ...signatures.validator,
        jsonSchema: {
          ...schema,
          properties: { ...schema.properties, signedBy: { bsonType: 'string' } },
        },
      },
      indexes: [
        {
          keys: [{ field: 'storageHash', direction: 1 }],
          kind: 'mongo-index',
          name: 'storageHash_1',
        },
      ],
    });

    const marked: SpaceCollection = {
      ...signatures,
      validator: {
        ...signatures.validator,
        jsonSchema: {
          ...schema,
          properties: {
            ...schema.properties,
            [PRISMA_COLLECTION_MARK]: { bsonType: ['null', 'bool'] },
          },
        },
      },
    };
    const onLocks = (kind: string, collection?: SpaceCollection) =>
      ({
        id: `op.${kind}`,
        label: kind,
        operationClass: 'additive',
        precheck: [],
        execute: [
          {
            description: kind,
            command: {
              kind,
              collection: 'prisma_locks',
              ...(collection === undefined
                ? {}
                : { validator: { $jsonSchema: collection.validator?.jsonSchema } }),
            },
          },
        ],
        postcheck: [],
      }) as unknown as MigrationPackage['ops'][number];
    const withLocks = { ...start, prisma_locks: marked };

    it('adds a collection with the mark', () => {
      expect(
        beyondAdditions(start, withLocks, later([onLocks('createCollection', marked)])),
      ).toEqual([]);
      expect(beyondAdditions(withLocks, withLocks, later([onLocks('collMod', marked)]))).toEqual(
        [],
      );
    });

    it.each([
      ['no validator', undefined],
      ['a validator without the mark', signatures],
    ])('refuses a create with %s, although the contract declares the mark', (_name, collection) => {
      expect(
        beyondAdditions(start, withLocks, later([onLocks('createCollection', collection)])),
      ).toEqual(['op.createCollection gives prisma_locks a validator without the mark']);
    });

    it.each(['createCollection', 'collMod'])(
      'refuses a %s that requires the mark, although the contract does not',
      (kind) => {
        const requiring: SpaceCollection = {
          ...marked,
          validator: {
            ...marked.validator,
            jsonSchema: {
              ...marked.validator?.jsonSchema,
              required: [...(schema.required ?? []), PRISMA_COLLECTION_MARK],
            },
          },
        };
        const from = kind === 'createCollection' ? start : withLocks;
        expect(beyondAdditions(from, withLocks, later([onLocks(kind, requiring)]))).toEqual([
          `op.${kind} requires _prisma in the documents of prisma_locks`,
        ]);
      },
    );

    it('refuses a new collection that no operation creates', () => {
      expect(beyondAdditions(start, withLocks, later([]))).toEqual([
        'has no operation that creates prisma_locks',
      ]);
    });

    it('refuses a later validator without the mark, although the contract declares it', () => {
      expect(
        beyondAdditions(withLocks, withLocks, later([onLocks('collMod', signatures)])),
      ).toEqual(['op.collMod gives prisma_locks a validator without the mark']);
    });

    it('keeps the mark of a collection it changes', () => {
      expect(
        beyondAdditions(
          { ...start, prisma_locks: marked },
          { ...start, prisma_locks: signatures },
          later([ddl('collMod')]),
        ),
      ).toEqual([`changes or removes property ${PRISMA_COLLECTION_MARK} of prisma_locks`]);
    });

    it('adds an optional property and an index', () => {
      expect(
        beyondAdditions(start, optionalProperty, later([ddl('collMod'), ddl('createIndex')])),
      ).toEqual([]);
    });

    it.each([
      [
        'a required property',
        withSignatures({
          ...signatures,
          validator: {
            ...signatures.validator,
            jsonSchema: {
              ...schema,
              properties: { ...schema.properties, signedBy: { bsonType: 'string' } },
              required: [...(schema.required ?? []), 'signedBy'],
            },
          },
        }),
      ],
      [
        'a changed property',
        withSignatures({
          ...signatures,
          validator: {
            ...signatures.validator,
            jsonSchema: {
              ...schema,
              properties: { ...schema.properties, storageHash: { bsonType: 'int' } },
            },
          },
        }),
      ],
      [
        'a removed property',
        withSignatures({
          ...signatures,
          validator: {
            ...signatures.validator,
            jsonSchema: { ...schema, properties: { _id: { bsonType: 'string' } } },
          },
        }),
      ],
      [
        'a validator that admits other fields',
        withSignatures({
          ...signatures,
          validator: {
            ...signatures.validator,
            jsonSchema: { ...schema, additionalProperties: true },
          },
        }),
      ],
      ['a new collection without the mark', { ...start, prisma_locks: signatures }],
      ['a new collection whose name lacks the prefix', { ...start, locks: marked }],
      ['a new collection with a name of the planner', { ...start, prisma_swap_locks: marked }],
    ])('refuses %s', (_name, end) => {
      expect(beyondAdditions(start, end, later([ddl('collMod')]))).not.toEqual([]);
    });

    it.each([['dropIndex'], ['dropCollection'], ['renameCollection'], ['createCollection']])(
      'refuses an operation that runs %s',
      (kind) => {
        expect(beyondAdditions(start, start, later([ddl(kind)]))).not.toEqual([]);
      },
    );

    it('refuses a data operation and a provided invariant', () => {
      const data = {
        id: 'op.data',
        label: 'data',
        operationClass: 'data',
        run: [],
      } as unknown as MigrationPackage['ops'][number];
      expect(beyondAdditions(start, start, later([data], ['inv']))).toEqual([
        'provides an invariant',
        'op.data is a data operation',
      ]);
    });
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
    expect(
      deserializeMongoOps(ops, { space: PRISMA_CONTRACT_SPACE_ID }).map((op) => op.id),
    ).toEqual(ops.map((op) => op.id));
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

  it("tells the owner of a project's own collection of one of Prisma's names that the database is unchanged, and to rename it by hand only when no model maps to it", () => {
    const checks = ops.find(({ id }) => id === '_prisma.check-collections-are-prisma-collections');
    const projectCollectionChecks = (checks?.precheck ?? []).filter(({ description }) =>
      description.includes("is the project's own"),
    );

    expect(
      projectCollectionChecks.map((check) => ('object' in check ? check.object : undefined)),
    ).toEqual(Object.values(PRISMA_COLLECTION_NAMES).map((name) => `collection "${name}"`));
    for (const { description } of projectCollectionChecks) {
      expect(description).toContain('so the database is unchanged.');
      expect(description).toContain('If no model maps to the collection, rename it with db.');
      expect(description).toContain('If a model maps to it, do not rename it by hand');
      expect(description).toContain(
        'as the upgrade instructions at https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app say',
      );
    }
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
