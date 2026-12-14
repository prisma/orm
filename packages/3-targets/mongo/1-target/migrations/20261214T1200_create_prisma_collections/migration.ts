#!/usr/bin/env -S node
import {
  CreateCollectionCommand,
  DropCollectionCommand,
  ListCollectionsCommand,
  MongoAndExpr,
  MongoExistsExpr,
  MongoFieldFilter,
  type MongoFilterExpr,
  type MongoMigrationCheck,
  type MongoMigrationPlanOperation,
  MongoNotExpr,
  MongoOrExpr,
} from '@internal/mongo-query-ast/control';
import type { MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import type { Document, MongoDocument } from '@internal/mongo-value';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
/**
 * The first migration of the `_prisma` contract space: Prisma's own collections `prisma_signatures`, `prisma_config` and `prisma_ledger`.
 *
 * Written by hand, because the planner cannot produce the checks or the moves. Every step is skipped when its result already holds, so it also brings up to date a database a release candidate set up: it moves the signature documents of the release candidates' `_prisma_migrations` into `prisma_signatures`, the policies on the application's signature into `prisma_config`, and the ledger documents into `prisma_ledger`, and drops it. What it finds is checked before anything changes, so a database whose collection of one of these names is the project's own stops here unchanged.
 *
 * MongoDB commits each command as it runs, so a run that stops part way leaves what it did. Running it again finishes: each collection is created only when absent, each copy skips the documents an earlier run copied, and `_prisma_migrations` is dropped only after every copy. While it is there and `prisma_signatures` has no document of the `_prisma` space, every read outside that space takes the records to be behind.
 *
 * Its names and validators are written out here, not taken from the target's shared constants, so a later change to those cannot change this migration.
 *
 * Re-emit `ops.json` and `migration.json` after editing, from `packages/3-targets/mongo/2-adapter`: `pnpm exec tsx ../1-target/migrations/20261214T1200_create_prisma_collections/migration.ts --config prisma-collections.config.ts`.
 */
import { Migration, MigrationCLI, rawAggregate } from '../../src/exports/migration';

const RELEASE_CANDIDATE_COLLECTION = '_prisma_migrations';
const PRISMA_SPACE = '_prisma';
const APPLICATION_SPACE = 'app';

type CollectionName = 'prisma_signatures' | 'prisma_config' | 'prisma_ledger';

interface PrismaCollection {
  readonly name: CollectionName;
  readonly jsonSchema: MongoDocument;
}

const string = { bsonType: 'string' };
const date = { bsonType: 'date' };

/** The validators the contract derives, and on `prisma_config` the one `_id` it may hold, which the contract cannot declare. */
const collections: readonly PrismaCollection[] = [
  {
    name: 'prisma_signatures',
    jsonSchema: {
      additionalProperties: false,
      bsonType: 'object',
      properties: {
        _id: string,
        invariants: { bsonType: 'array', items: string },
        profileHash: string,
        storageHash: string,
        updatedAt: date,
      },
      required: ['_id', 'invariants', 'profileHash', 'storageHash', 'updatedAt'],
    },
  },
  {
    name: 'prisma_config',
    jsonSchema: {
      additionalProperties: false,
      bsonType: 'object',
      properties: {
        _id: { bsonType: 'int', enum: [1] },
        policies: {},
      },
      required: ['_id', 'policies'],
    },
  },
  {
    name: 'prisma_ledger',
    jsonSchema: {
      additionalProperties: false,
      bsonType: 'object',
      properties: {
        _id: { bsonType: 'objectId' },
        appliedAt: date,
        from: string,
        migrationHash: string,
        migrationName: string,
        operations: {},
        space: string,
        to: string,
      },
      required: [
        '_id',
        'appliedAt',
        'from',
        'migrationHash',
        'migrationName',
        'operations',
        'space',
        'to',
      ],
    },
  },
];

const listCollections = new ListCollectionsCommand();

const named = (name: string): MongoFilterExpr => MongoFieldFilter.eq('name', name);

const projectCollectionRename = (name: string): string =>
  `This check runs before the first migration changes anything, so the database is unchanged. If no model maps to the collection, rename it with db.${name}.renameCollection(<other name>), change the code that names it, then run the command again. If a model maps to it, do not rename it by hand, unless the database records no contract signature for the contract space whose model maps to it: rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, then upgrade and run the command again.`;

const noCollection = (
  description: string,
  object: string,
  filter: MongoFilterExpr,
): MongoMigrationCheck => ({
  description,
  source: listCollections,
  filter,
  expect: 'notExists',
  object,
});

const noDocument = (description: string, source: MongoQueryPlan): MongoMigrationCheck => ({
  description,
  source,
  filter: MongoExistsExpr.exists('_id'),
  expect: 'notExists',
});

function checkOperation(
  id: string,
  label: string,
  precheck: readonly MongoMigrationCheck[],
): MongoMigrationPlanOperation {
  return { id, label, operationClass: 'additive', precheck, execute: [], postcheck: [] };
}

/** Whether `field` holds a value of one of `types`, as the aggregation `$type` names them; unlike the query `$type`, an array is of type `array` only, never of the type of its elements. */
const hasType = (field: string, ...types: readonly string[]): Document => ({
  $expr: { $in: [{ $type: `$${field}` }, types] },
});

/** A signature document as every release candidate of Prisma 8 wrote it. */
const releaseCandidateSignature: Document = {
  $and: [
    hasType('type', 'missing'),
    hasType('_id', 'string'),
    { $expr: { $eq: ['$_id', '$space'] } },
    hasType('storageHash', 'string'),
    hasType('profileHash', 'string'),
    {
      $expr: {
        $cond: [
          { $isArray: '$invariants' },
          {
            $allElementsTrue: [
              { $map: { input: '$invariants', in: { $eq: [{ $type: '$$this' }, 'string'] } } },
            ],
          },
          { $eq: [{ $type: '$invariants' }, 'missing'] },
        ],
      },
    },
    hasType('updatedAt', 'missing', 'date'),
  ],
};

/** A ledger document as every release candidate of Prisma 8 wrote it. */
const releaseCandidateLedgerEntry: Document = {
  $and: [
    hasType('_id', 'objectId'),
    { $expr: { $eq: ['$type', 'ledger'] } },
    ...['space', 'from', 'to', 'migrationName', 'migrationHash'].map((field) =>
      hasType(field, 'string'),
    ),
    hasType('operations', 'array'),
    hasType('appliedAt', 'date'),
  ],
};

/** The paths of a view's listing at which a pipeline stage names a collection it reads, in its pipeline and in the pipelines of its `$lookup` and `$unionWith` stages, three levels deep. */
function collectionReadPaths(pipeline: string, depth: number): readonly string[] {
  const here = [
    `${pipeline}.$lookup.from`,
    `${pipeline}.$graphLookup.from`,
    `${pipeline}.$unionWith`,
    `${pipeline}.$unionWith.coll`,
  ];
  if (depth === 1) return here;
  return [
    ...here,
    ...collectionReadPaths(`${pipeline}.$lookup.pipeline`, depth - 1),
    ...collectionReadPaths(`${pipeline}.$unionWith.pipeline`, depth - 1),
  ];
}

/** The documents of `_prisma_migrations` matching `match` that have no document of the same `_id` in `into`. */
function notCopied(match: Document, into: CollectionName): MongoQueryPlan {
  return rawAggregate(RELEASE_CANDIDATE_COLLECTION, [
    { $match: match },
    { $lookup: { from: into, localField: '_id', foreignField: '_id', as: 'copy' } },
    { $match: { copy: { $size: 0 } } },
    { $limit: 1 },
  ]);
}

/** The documents of `_prisma_migrations` matching `match` whose copy, as `lookup` finds it, is missing or differs from them in one of `fields`, each compared with the expression the move writes it from. */
function notCopiedAsTheyAre(
  match: Document,
  lookup: Document,
  fields: Readonly<Record<string, unknown>>,
): MongoQueryPlan {
  return rawAggregate(RELEASE_CANDIDATE_COLLECTION, [
    { $match: match },
    { $lookup: { ...lookup, as: 'copy' } },
    {
      $match: {
        $expr: {
          $let: {
            vars: { copy: { $first: '$copy' } },
            in: {
              $or: [
                { $eq: [{ $type: '$$copy' }, 'missing'] },
                ...Object.entries(fields).map(([field, source]) => ({
                  $ne: [`$$copy.${field}`, source],
                })),
              ],
            },
          },
        },
      },
    },
    { $limit: 1 },
  ]);
}

function moveOperation(options: {
  readonly id: string;
  readonly label: string;
  readonly into: CollectionName;
  readonly match: Document;
  readonly project: Document;
  readonly whenMatched: 'keepExisting' | 'replace';
  readonly copied: MongoQueryPlan;
  readonly copiedDescription: string;
}) {
  return {
    id: options.id,
    label: options.label,
    operationClass: 'data' as const,
    name: options.id,
    precheck: [],
    run: [
      rawAggregate(RELEASE_CANDIDATE_COLLECTION, [
        { $match: options.match },
        { $project: options.project },
        {
          $merge: {
            into: options.into,
            on: '_id',
            whenMatched: options.whenMatched,
            whenNotMatched: 'insert',
          },
        },
      ]),
    ],
    postcheck: [
      {
        description: options.copiedDescription,
        source: options.copied,
        filter: MongoExistsExpr.exists('_id'),
        expect: 'notExists' as const,
      },
    ],
  };
}

const signatureMatch: Document = { type: { $exists: false }, _id: { $ne: PRISMA_SPACE } };
const ledgerMatch: Document = { type: 'ledger' };
const policiesMatch: Document = { _id: APPLICATION_SPACE, 'meta.policies': { $exists: true } };

/** What each copy must leave: checked after the copy, and again before `_prisma_migrations` is dropped. */
const ledgerCopied = {
  description: `Every ledger entry of collection "${RELEASE_CANDIDATE_COLLECTION}" must have its copy, of the same _id, in "prisma_ledger".`,
  source: notCopied(ledgerMatch, 'prisma_ledger'),
};
const signaturesCopied = {
  description: `Every contract signature of collection "${RELEASE_CANDIDATE_COLLECTION}" but one of the space "${PRISMA_SPACE}", whose document in "prisma_signatures" only the runner writes, must have its copy, of the same _id and with the same hashes and invariants, in "prisma_signatures".`,
  source: notCopiedAsTheyAre(
    signatureMatch,
    { from: 'prisma_signatures', localField: '_id', foreignField: '_id' },
    {
      storageHash: '$storageHash',
      profileHash: '$profileHash',
      invariants: { $ifNull: ['$invariants', []] },
    },
  ),
};
const policiesCopied = {
  description: `When the application's contract signature in collection "${RELEASE_CANDIDATE_COLLECTION}" records policies, "prisma_config" must hold the same policies.`,
  source: notCopiedAsTheyAre(
    policiesMatch,
    { from: 'prisma_config', pipeline: [{ $match: { _id: 1 } }] },
    { policies: '$meta.policies' },
  ),
};

export default class M extends Migration {
  override describe() {
    return {
      from: null,
      to: '2ece4b2c323cbb12bdd2534dc6b7e34e6c53c16876ae1f292b41cffe87794065',
    };
  }

  override get operations() {
    return [
      checkOperation(
        '_prisma.check-release-candidate-collection',
        `Check that collection "${RELEASE_CANDIDATE_COLLECTION}" holds only what the release candidates wrote`,
        [
          noCollection(
            `Collection "${RELEASE_CANDIDATE_COLLECTION}", which the release candidates of Prisma 8 created, must not be a view. Prisma brings up to date only the collection the release candidates created, and leaves a view of that name as it is. Rename the view, then run the command again.`,
            `collection "${RELEASE_CANDIDATE_COLLECTION}"`,
            MongoAndExpr.of([
              named(RELEASE_CANDIDATE_COLLECTION),
              MongoFieldFilter.eq('type', 'view'),
            ]),
          ),
          noCollection(
            `No view may read from collection "${RELEASE_CANDIDATE_COLLECTION}", which the release candidates of Prisma 8 created, because Prisma drops it once its documents are moved into its own collections, and the view would then read nothing. Drop each such view, then create it again over Prisma's own collections once the command has run.`,
            `collection "${RELEASE_CANDIDATE_COLLECTION}"`,
            MongoAndExpr.of([
              MongoFieldFilter.eq('type', 'view'),
              MongoOrExpr.of(
                ['options.viewOn', ...collectionReadPaths('options.pipeline', 3)].map((path) =>
                  MongoFieldFilter.eq(path, RELEASE_CANDIDATE_COLLECTION),
                ),
              ),
            ]),
          ),
          noDocument(
            `Collection "${RELEASE_CANDIDATE_COLLECTION}", which the release candidates of Prisma 8 created, must hold only the contract signatures and ledger entries they wrote, because Prisma moves those into its own collections and then drops it, so any other document would be lost. Copy each other document to a collection of the project's own, delete it from "${RELEASE_CANDIDATE_COLLECTION}", then run the command again.`,
            rawAggregate(RELEASE_CANDIDATE_COLLECTION, [
              { $match: { $nor: [releaseCandidateSignature, releaseCandidateLedgerEntry] } },
              { $limit: 1 },
            ]),
          ),
        ],
      ),
      checkOperation(
        '_prisma.check-collections-are-prisma-collections',
        "Check that the collections of Prisma's names are Prisma's",
        [
          ...collections.map(({ name }) =>
            noCollection(
              `Collection "${name}" must not be the name of a view, because Prisma keeps its own records in a collection of this name, and MongoDB gives collections and views names from one set. Rename the view, change every place that names it, then run the command again.`,
              `collection "${name}"`,
              MongoAndExpr.of([named(name), MongoFieldFilter.eq('type', 'view')]),
            ),
          ),
          noCollection(
            `Collection "prisma_signatures", when it exists, must have a validator that declares "_id", "storageHash" and "profileHash" as strings and "invariants" as an array, because Prisma reads its records through those fields, so a collection "prisma_signatures" without them is the project's own. ${projectCollectionRename('prisma_signatures')}`,
            'collection "prisma_signatures"',
            MongoAndExpr.of([
              named('prisma_signatures'),
              new MongoNotExpr(
                MongoAndExpr.of(
                  [
                    ['_id', 'string'],
                    ['storageHash', 'string'],
                    ['profileHash', 'string'],
                    ['invariants', 'array'],
                  ].map(([field, bsonType]) =>
                    MongoFieldFilter.eq(
                      `options.validator.$jsonSchema.properties.${field}.bsonType`,
                      bsonType ?? '',
                    ),
                  ),
                ),
              ),
            ]),
          ),
          ...collections
            .filter(({ name }) => name !== 'prisma_signatures')
            .map(({ name, jsonSchema }) =>
              noCollection(
                `Collection "${name}", when it exists, must have the validator Prisma creates it with, because Prisma keeps its own records in a collection of this name and never mixes them with a project's own, so a collection "${name}" with another validator, or none, is the project's own. ${projectCollectionRename(name)}`,
                `collection "${name}"`,
                MongoAndExpr.of([
                  named(name),
                  new MongoNotExpr(
                    MongoAndExpr.of([
                      MongoFieldFilter.eq('options.validator', { $jsonSchema: jsonSchema }),
                      MongoFieldFilter.eq('options.validationLevel', 'strict'),
                      MongoFieldFilter.eq('options.validationAction', 'error'),
                    ]),
                  ),
                ]),
              ),
            ),
        ],
      ),
      ...collections.map(
        ({ name, jsonSchema }): MongoMigrationPlanOperation => ({
          id: `_prisma.create-collection.${name}`,
          label: `Create collection "${name}"`,
          operationClass: 'additive',
          precheck: [],
          execute: [
            {
              description: `create collection "${name}"`,
              command: new CreateCollectionCommand(name, {
                validator: { $jsonSchema: jsonSchema },
                validationLevel: 'strict',
                validationAction: 'error',
              }),
            },
          ],
          postcheck: [
            {
              description: `Collection "${name}" must exist.`,
              source: listCollections,
              filter: named(name),
              expect: 'exists',
              object: `collection "${name}"`,
            },
          ],
        }),
      ),
      moveOperation({
        id: '_prisma.move-ledger',
        label: `Move the ledger entries of collection "${RELEASE_CANDIDATE_COLLECTION}" into "prisma_ledger"`,
        into: 'prisma_ledger',
        match: ledgerMatch,
        project: {
          _id: 1,
          space: 1,
          from: 1,
          to: 1,
          migrationName: 1,
          migrationHash: 1,
          operations: 1,
          appliedAt: 1,
        },
        whenMatched: 'keepExisting',
        copied: ledgerCopied.source,
        copiedDescription: ledgerCopied.description,
      }),
      moveOperation({
        id: '_prisma.move-signatures',
        label: `Move the contract signatures of collection "${RELEASE_CANDIDATE_COLLECTION}" into "prisma_signatures"`,
        into: 'prisma_signatures',
        match: signatureMatch,
        project: {
          _id: 1,
          storageHash: 1,
          profileHash: 1,
          invariants: { $ifNull: ['$invariants', []] },
          updatedAt: { $ifNull: ['$updatedAt', '$$NOW'] },
        },
        whenMatched: 'replace',
        copied: signaturesCopied.source,
        copiedDescription: signaturesCopied.description,
      }),
      moveOperation({
        id: '_prisma.move-policies',
        label: `Move the policies on the application's contract signature in collection "${RELEASE_CANDIDATE_COLLECTION}" into "prisma_config"`,
        into: 'prisma_config',
        match: policiesMatch,
        project: { _id: { $literal: 1 }, policies: '$meta.policies' },
        whenMatched: 'replace',
        copied: policiesCopied.source,
        copiedDescription: policiesCopied.description,
      }),
      {
        id: '_prisma.drop-release-candidate-collection',
        label: `Drop collection "${RELEASE_CANDIDATE_COLLECTION}"`,
        operationClass: 'destructive',
        precheck: [ledgerCopied, signaturesCopied, policiesCopied].map(
          ({ description, source }): MongoMigrationCheck => ({
            description: `${description} Prisma drops collection "${RELEASE_CANDIDATE_COLLECTION}" only then, since a document a release candidate's command wrote after it was copied would be lost with it. Stop every command of a release candidate, then run the command again: it copies what is left.`,
            source,
            filter: MongoExistsExpr.exists('_id'),
            expect: 'notExists',
          }),
        ),
        execute: [
          {
            description: `drop collection "${RELEASE_CANDIDATE_COLLECTION}"`,
            command: new DropCollectionCommand(RELEASE_CANDIDATE_COLLECTION),
          },
        ],
        postcheck: [
          noCollection(
            `Collection "${RELEASE_CANDIDATE_COLLECTION}" must no longer exist once its documents are moved into Prisma's own collections.`,
            `collection "${RELEASE_CANDIDATE_COLLECTION}"`,
            named(RELEASE_CANDIDATE_COLLECTION),
          ),
        ],
      },
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
