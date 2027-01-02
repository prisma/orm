import { MongoFieldFilter, RawAggregateCommand } from '@internal/mongo-query-ast/execution';
import { ObjectId } from 'bson';
import { MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  collMod,
  dataTransform,
  deleteDocuments,
  rawAggregate,
  renameCollection,
  setValidation,
} from '../src/core/migrations/migration-factories';
import { deserializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { executeFromMigrationDirectory, failureFields, makeHarness } from './mongo-runner-harness';

/** Runs `ops` as an application migration on disk, whose migration.ts the advice can name. */
const execute = (
  harness: Parameters<typeof executeFromMigrationDirectory>[0],
  ops: Parameters<typeof executeFromMigrationDirectory>[1],
  executionChecks?: Parameters<typeof executeFromMigrationDirectory>[3],
) =>
  executeFromMigrationDirectory(harness, ops, { dirName: '20261201T0000_change' }, executionChecks);

describe('MongoMigrationRunner, a copy in a data transform that the target collection rejects', () => {
  const FIND =
    'To find the documents that do not fit, in mongosh run the copy\'s pipeline on collection users without its last stage, followed by { $set: { _id: { $cond: [{ $eq: [{ $type: "$_id" }, "missing"] }, new ObjectId(), "$_id"] } } } and { $match: { $nor: [db.getCollectionInfos({ name: "members" })[0].options.validator] } }.';
  const rejected = () =>
    new MongoServerError({
      ok: 0,
      code: 121,
      codeName: 'DocumentValidationFailure',
      errmsg: 'PlanExecutor error during aggregation :: caused by :: Document failed validation',
    });

  it('calls it a copy into that collection, and with no later validator update names the pipeline to fix', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(rejected());

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
      }),
    ]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        'Operation data_transform.move User to members failed: the validator of collection members rejected a document the copy wrote',
      why: "MongoDB error 121 (DocumentValidationFailure): Document failed validation. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. No later operation of this migration updates the validator of collection members, so change the pipeline in the migration's migration.ts so the documents it writes fit the validator; then run that migration.ts with node; then run the command again. The operations that ran before the failure stay applied.",
      meta: {
        operationId: 'data_transform.move User to members',
        mongoCode: 121,
        codeName: 'DocumentValidationFailure',
        collection: 'members',
      },
    });
  });

  it('names the option that skips validation when a later operation of the migration updates the validator', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(rejected());

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
      }),
      setValidation('members', { bsonType: 'object' }, { checkDocuments: true }),
    ]);

    expect(failureFields(result.assertNotOk()).why).toBe(
      "MongoDB error 121 (DocumentValidationFailure): Document failed validation. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. A later operation of this migration updates the validator of collection members: in the migration's migration.ts, write the copy with rawAggregate(collection, pipeline, { bypassDocumentValidation: true }), so that update checks the moved documents. Then run that migration.ts with node; then run the command again. The operations that ran before the failure stay applied.",
    );
  });

  describe('when a later validator update does not check the documents, says to make it check them and the copy skip validation, or make the copy fit', () => {
    const copy = dataTransform('move User to members', {
      run: () =>
        rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
    });
    const advice = (collection: string) =>
      `MongoDB error 121 (DocumentValidationFailure): Document failed validation. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. A later operation of this migration updates the validator of collection ${collection} without checking the documents already in it. In the migration's migration.ts, set checkDocuments to true on that update and in the migration's migration.ts, write the copy with rawAggregate(collection, pipeline, { bypassDocumentValidation: true }), so the copy writes under the old validator and that update checks every document, the moved ones too: run that migration.ts with node; then run the command again. Or change the pipeline in the migration's migration.ts so the documents it writes fit the validator; then run that migration.ts with node; then run the command again. The operations that ran before the failure stay applied.`;

    it.each([
      [
        'the update follows the copy',
        [setValidation('members', { bsonType: 'object' })],
        'members',
      ],
      [
        'the delete of the moved documents comes between them, as the routes write a move',
        [
          deleteDocuments({ collection: 'users', filter: { kind: 'user' } }),
          setValidation('members', { bsonType: 'object' }),
        ],
        'members',
      ],
      [
        'the target is renamed between them',
        [renameCollection('members', 'people'), setValidation('people', { bsonType: 'object' })],
        'members, as collection people,',
      ],
    ])('%s', async (_name, later, collection) => {
      const harness = makeHarness();
      harness.driver.failAggregateWith(rejected());

      const result = await execute(harness, [copy, ...later]);

      expect(failureFields(result.assertNotOk()).why).toBe(advice(collection));
    });
  });

  describe('does not take a later precheck for the check of the documents against the new validator when it differs from that check', () => {
    const validator = { $jsonSchema: { bsonType: 'object' } };
    const checked = setValidation('members', validator.$jsonSchema, { checkDocuments: true });
    const collectionExists = checked.precheck.slice(0, -1);
    const documentsFit = checked.precheck.at(-1);
    if (documentsFit === undefined) {
      throw new Error('setValidation with checkDocuments has no document check');
    }
    const withPipeline = (pipeline: ReadonlyArray<Record<string, unknown>>) => ({
      ...documentsFit,
      source: rawAggregate('members', pipeline),
    });
    const rejectedByValidator = { $match: { $nor: [validator] } };

    it.each([
      [
        'matches another filter',
        withPipeline([{ $match: { email: { $exists: true } } }, { $limit: 1 }]),
      ],
      ['expects a document to exist', { ...documentsFit, expect: 'exists' as const }],
      [
        'keeps only the documents a narrower filter selects',
        { ...documentsFit, filter: MongoFieldFilter.eq('_id', 'sentinel') },
      ],
      [
        'has a stage other than $limit after the $match',
        withPipeline([rejectedByValidator, { $project: { _id: 1 } }]),
      ],
    ])('a precheck that %s', async (_name, precheck) => {
      const harness = makeHarness();
      harness.driver.failAggregateWith(rejected());

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () =>
            rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
        }),
        { ...checked, precheck: [...collectionExists, precheck] },
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(
        'A later operation of this migration updates the validator of collection members without checking the documents already in it',
      );
    });
  });

  it('says what a later validator removal does, which checks nothing', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(rejected());

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
      }),
      collMod('members', { validator: {}, validationLevel: 'strict', validationAction: 'error' }),
    ]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      "MongoDB error 121 (DocumentValidationFailure): Document failed validation. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. A later operation of this migration removes the validator of collection members: in the migration's migration.ts, write the copy with rawAggregate(collection, pipeline, { bypassDocumentValidation: true }), so the copy does not have to fit the validator that is then removed. Then run that migration.ts with node; then run the command again. The operations that ran before the failure stay applied.",
    );
  });

  it('finds a later validator update on the target under the name a later rename gives it', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(rejected());

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
      }),
      renameCollection('members', 'people'),
      setValidation('people', { bsonType: 'object' }, { checkDocuments: true }),
    ]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      'A later operation of this migration updates the validator of collection members, as collection people:',
    );
  });

  it('names the document the validator rejected, and where to find it, when MongoDB names it', async () => {
    const harness = makeHarness();
    const id = new ObjectId('6650a1b2c3d4e5f6a7b8c9d0');
    harness.driver.failAggregateWith(
      new MongoServerError({
        ok: 0,
        code: 121,
        codeName: 'DocumentValidationFailure',
        errmsg: 'PlanExecutor error during aggregation :: caused by :: Document failed validation',
        errInfo: { failingDocumentId: id, details: {} },
      }),
    );

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
      }),
    ]);

    expect(failureFields(result.assertNotOk()).why).toContain(
      'Document failed validation. The rejected document has _id ObjectId("6650a1b2c3d4e5f6a7b8c9d0"): find it with db.getCollection("users").find({ _id: ObjectId("6650a1b2c3d4e5f6a7b8c9d0") }) in mongosh. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. No later operation of this migration updates the validator of collection members, so fix that document in its source and run the command again, or change the pipeline in the migration\'s migration.ts so the documents it writes fit the validator; then run that migration.ts with node; then run the command again.',
    );
  });

  describe('names the rejected document without a lookup in the source when the pipeline may change its _id', () => {
    const id = new ObjectId('6650a1b2c3d4e5f6a7b8c9d0');
    const failWithId = (harness: ReturnType<typeof makeHarness>) =>
      harness.driver.failAggregateWith(
        new MongoServerError({
          ok: 0,
          code: 121,
          codeName: 'DocumentValidationFailure',
          errmsg:
            'PlanExecutor error during aggregation :: caused by :: Document failed validation',
          errInfo: { failingDocumentId: id, details: {} },
        }),
      );

    it.each([
      ['groups the documents', [{ $group: { _id: '$kind' } }]],
      ['counts by a field', [{ $sortByCount: '$kind' }]],
      [
        'drops _id and then groups the documents',
        [{ $unset: '_id' }, { $group: { _id: '$kind' } }, { $project: { count: 1 } }],
      ],
    ])('a pipeline that %s', async (_name, stages) => {
      const harness = makeHarness();
      failWithId(harness);

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () =>
            rawAggregate('users', [
              { $match: { kind: 'user' } },
              ...stages,
              { $merge: { into: 'members' } },
            ]),
        }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(
        'Document failed validation. The copy wrote the rejected document with _id ObjectId("6650a1b2c3d4e5f6a7b8c9d0"). Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. No later operation of this migration updates the validator of collection members, so change the pipeline',
      );
    });

    it.each([
      ['matches on _id', {}],
      ['matches on another field', { on: 'email' }],
    ])(
      "a $merge that %s and updates the matched document with a pipeline, since the _id is then the target document's",
      async (_name, match) => {
        const harness = makeHarness();
        failWithId(harness);

        const result = await execute(harness, [
          dataTransform('move User to members', {
            run: () =>
              rawAggregate('users', [
                { $match: { kind: 'user' } },
                { $merge: { into: 'members', ...match, whenMatched: [{ $set: { seen: true } }] } },
              ]),
          }),
        ]);

        expect(failureFields(result.assertNotOk()).why).toContain(
          'Document failed validation. MongoDB names the rejected document by the _id ObjectId("6650a1b2c3d4e5f6a7b8c9d0") of the document in collection members that the $merge matched or would insert, which need not be the _id of a document in collection users. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. No later operation of this migration updates the validator of collection members, so change the pipeline',
        );
      },
    );

    it.each([
      ['drops _id with $project', [{ $project: { _id: 0, email: 1 } }, { $merge: 'members' }]],
      ['drops _id with $unset', [{ $unset: '_id' }, { $merge: 'members' }]],
      ['drops _id among other fields', [{ $unset: ['kind', '_id'] }, { $out: 'members' }]],
      [
        'drops _id and updates the matched document with a pipeline',
        [
          { $unset: '_id' },
          { $merge: { into: 'members', on: 'email', whenMatched: [{ $set: { seen: true } }] } },
        ],
      ],
      ['merges on another field', [{ $merge: { into: 'members', on: 'email' } }]],
      ['sets _id', [{ $set: { _id: '$legacyId' } }, { $merge: 'members' }]],
      ['removes _id with $$REMOVE', [{ $project: { _id: '$$REMOVE' } }, { $out: 'members' }]],
      [
        'replaces the document with an embedded one',
        [{ $replaceRoot: { newRoot: '$profile' } }, { $out: 'members' }],
      ],
    ])(
      'leaves out an _id that may belong to no document, for a pipeline that %s',
      async (_name, stages) => {
        const harness = makeHarness();
        failWithId(harness);

        const result = await execute(harness, [
          dataTransform('move User to members', {
            run: () => rawAggregate('users', [{ $match: { kind: 'user' } }, ...stages]),
          }),
        ]);

        const { why } = failureFields(result.assertNotOk());
        expect(why).not.toContain('6650a1b2c3d4e5f6a7b8c9d0');
        expect(why).toMatch(
          /Document failed validation\. (To find the documents that do not fit|Documents the copy wrote before the error)/,
        );
      },
    );

    it.each([
      ['an $out', { $out: 'members' }, FIND],
      [
        'an $out into another database',
        { $out: { db: 'archive', coll: 'members' } },
        FIND.replace('db.getCollectionInfos', 'db.getSiblingDB("archive").getCollectionInfos'),
      ],
      ['a $merge that merges', { $merge: 'members' }, ''],
      [
        'a $merge that updates with a pipeline',
        { $merge: { into: 'members', whenMatched: [{ $set: { seen: true } }] } },
        '',
      ],
      ['a $merge that replaces', { $merge: { into: 'members', whenMatched: 'replace' } }, FIND],
      [
        'a $merge that replaces a document matched on another field, and so keeps its _id',
        { $merge: { into: 'members', on: 'email', whenMatched: 'replace' } },
        '',
      ],
      ['a $merge that only inserts', { $merge: { into: 'members', whenMatched: 'fail' } }, FIND],
    ])(
      'says before its advice how to find the documents that do not fit, unless the copy may change existing ones, for %s',
      async (_name, write, find) => {
        const harness = makeHarness();
        failWithId(harness);

        const result = await execute(harness, [
          dataTransform('move User to members', {
            run: () => rawAggregate('users', [{ $unset: '_id' }, write]),
          }),
        ]);

        expect(failureFields(result.assertNotOk()).why).toContain(
          `Document failed validation. ${find === '' ? '' : `${find} `}${'$out' in write ? 'Collection' : 'Documents'}`,
        );
      },
    );

    it('names the rules that MongoDB says a document breaks when a $merge may have changed it, and none of its values', async () => {
      const harness = makeHarness();
      harness.driver.failAggregateWith(
        new MongoServerError({
          ok: 0,
          code: 121,
          codeName: 'DocumentValidationFailure',
          errmsg:
            'PlanExecutor error during aggregation :: caused by :: Document failed validation',
          errInfo: {
            failingDocumentId: id,
            details: {
              operatorName: '$jsonSchema',
              schemaRulesNotSatisfied: [
                { operatorName: 'additionalProperties', additionalProperties: ['note', 'x'] },
                { operatorName: 'required', missingProperties: ['name'] },
                {
                  operatorName: 'properties',
                  propertiesNotSatisfied: [
                    {
                      propertyName: 'user',
                      details: [{ operatorName: 'bsonType', consideredValue: 'secret' }],
                    },
                  ],
                },
                { operatorName: 'oneOf', schemasNotSatisfied: [] },
              ],
            },
          },
        }),
      );

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () => rawAggregate('users', [{ $merge: { into: 'members', on: 'email' } }]),
        }),
      ]);

      const { why } = failureFields(result.assertNotOk());
      expect(why).toContain(
        'MongoDB rejected a document that the copy writes: it has "note", "x", which the validator does not allow; it lacks "name"; the validator does not accept its value of "user"; it does not meet the validator\'s oneOf. Documents',
      );
      expect(why).not.toContain('secret');
    });

    it.each([
      [
        'names the field whose value an additionalProperties schema rejects',
        [{ operatorName: 'additionalProperties', failingProperty: 'note' }],
        'MongoDB rejected a document that the copy writes: the validator does not accept its value of "note". ',
      ],
      [
        'leaves out the rules that name no field',
        [
          { operatorName: 'additionalProperties' },
          { operatorName: 'properties', propertiesNotSatisfied: [] },
          { operatorName: 'required', missingProperties: ['name'] },
        ],
        'MongoDB rejected a document that the copy writes: it lacks "name". ',
      ],
      [
        'says nothing of the rules when none names a field',
        [{ operatorName: 'required' }, { operatorName: 'properties' }],
        '',
      ],
    ])('%s', async (_name, schemaRulesNotSatisfied, says) => {
      const harness = makeHarness();
      harness.driver.failAggregateWith(
        new MongoServerError({
          ok: 0,
          code: 121,
          codeName: 'DocumentValidationFailure',
          errmsg:
            'PlanExecutor error during aggregation :: caused by :: Document failed validation',
          errInfo: { failingDocumentId: id, details: { schemaRulesNotSatisfied } },
        }),
      );

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () => rawAggregate('users', [{ $merge: { into: 'members', on: 'email' } }]),
        }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(
        `Document failed validation. ${says}Documents the copy wrote`,
      );
    });

    it.each([
      ['prints the query for a $jsonSchema validator', '$jsonSchema', `${FIND} `],
      ['prints no query for a validator of query operators', '$eq', ''],
    ])('%s', async (_name, operatorName, find) => {
      const harness = makeHarness();
      harness.driver.failAggregateWith(
        new MongoServerError({
          ok: 0,
          code: 121,
          codeName: 'DocumentValidationFailure',
          errmsg:
            'PlanExecutor error during aggregation :: caused by :: Document failed validation',
          errInfo: { failingDocumentId: id, details: { operatorName } },
        }),
      );

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () => rawAggregate('users', [{ $unset: '_id' }, { $out: 'members' }]),
        }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(
        `Document failed validation. ${find}Collection members is as it was`,
      );
    });

    it("runs the query with the copy's collation when it has one", async () => {
      const harness = makeHarness();
      failWithId(harness);
      const pipeline = [{ $unset: '_id' }, { $out: 'members' }];

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () => ({
            ...rawAggregate('users', pipeline),
            command: new RawAggregateCommand('users', pipeline, {
              collation: { locale: 'en', strength: 2 },
            }),
          }),
        }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(
        'run the copy\'s pipeline on collection users with the copy\'s collation {"locale":"en","strength":2} and without its last stage',
      );
    });

    it.each([
      ['lists _id in $project', { $project: { _id: 1, email: 1 } }],
      ['lists _id in $project as true', { $project: { _id: true, email: true } }],
      ['joins documents', { $lookup: { from: 'teams', pipeline: [], as: 'teams' } }],
      ['unwinds a list', { $unwind: '$tags' }],
      ['unwinds a list with its index', { $unwind: { path: '$tags', includeArrayIndex: 'n' } }],
      [
        'sorts by distance',
        { $geoNear: { near: { type: 'Point', coordinates: [0, 0] }, distanceField: 'away' } },
      ],
    ])('keeps the lookup for a pipeline that %s', async (_name, stage) => {
      const harness = makeHarness();
      failWithId(harness);

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () => rawAggregate('users', [stage, { $merge: 'members' }]),
        }),
      ]);

      const { why } = failureFields(result.assertNotOk());
      expect(why).toContain(
        'find it with db.getCollection("users").find({ _id: ObjectId("6650a1b2c3d4e5f6a7b8c9d0") }) in mongosh.',
      );
      expect(why).not.toContain('To find the documents that do not fit');
    });

    it.each([
      ['joins into _id', { $lookup: { from: 'teams', pipeline: [], as: '_id' } }],
      ['unwinds inside _id', { $unwind: '$_id.tags' }],
      [
        'writes the index of a list into _id',
        { $unwind: { path: '$tags', includeArrayIndex: '_id' } },
      ],
      [
        'writes the distance into _id',
        { $geoNear: { near: { type: 'Point', coordinates: [0, 0] }, distanceField: '_id' } },
      ],
      ['computes _id in $project', { $project: { _id: '$legacyId' } }],
    ])('names no document for a pipeline that %s', async (_name, stage) => {
      const harness = makeHarness();
      failWithId(harness);

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () => rawAggregate('users', [stage, { $out: 'members' }]),
        }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(FIND);
    });

    it.each([
      ['leaves out on', { into: 'members' }],
      ['matches on _id', { into: 'members', on: '_id' }],
      ['matches on _id alone, as a list', { into: 'members', on: ['_id'] }],
      ['replaces the matched document', { into: 'members', whenMatched: 'replace' }],
    ])('keeps the lookup for a $merge that %s', async (_name, merge) => {
      const harness = makeHarness();
      failWithId(harness);

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () => rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: merge }]),
        }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(
        'find it with db.getCollection("users").find({ _id: ObjectId("6650a1b2c3d4e5f6a7b8c9d0") }) in mongosh.',
      );
    });

    it('keeps the lookup when the stages before the copy keep _id', async () => {
      const harness = makeHarness();
      failWithId(harness);

      const result = await execute(harness, [
        dataTransform('move User to members', {
          run: () =>
            rawAggregate('users', [
              { $match: { kind: 'user' } },
              { $set: { email_address: '$email' } },
              { $unset: ['email'] },
              { $project: { kind: 0 } },
              { $merge: { into: 'members' } },
            ]),
        }),
      ]);

      expect(failureFields(result.assertNotOk()).why).toContain(
        'find it with db.getCollection("users").find({ _id: ObjectId("6650a1b2c3d4e5f6a7b8c9d0") }) in mongosh.',
      );
    });
  });

  it('names the database of a copy into another database, and gives both routes, since the migration updates validators of its own database only', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(rejected());

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [
            { $match: { kind: 'user' } },
            { $merge: { into: { db: 'archive', coll: 'members' } } },
          ]),
      }),
    ]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      message:
        'Operation data_transform.move User to members failed: the validator of collection archive.members rejected a document the copy wrote',
      why: expect.stringContaining(
        "If a later validator update checks the documents of collection archive.members against a new validator, in the migration's migration.ts, write the copy with rawAggregate(collection, pipeline, { bypassDocumentValidation: true }), so that update checks the moved documents; then run that migration.ts with node; then run the command again. Otherwise change the pipeline",
      ),
    });
  });

  it('says an $out stage leaves its collection as it was, since it replaces the collection only when it succeeds', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(rejected());

    const result = await execute(harness, [
      dataTransform('rebuild members', {
        run: () => rawAggregate('users', [{ $match: { kind: 'user' } }, { $out: 'members' }]),
      }),
    ]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      message:
        'Operation data_transform.rebuild members failed: the validator of collection members rejected a document the $out stage wrote',
      why: expect.stringContaining(
        'Collection members is as it was: an $out stage replaces it only when the whole pipeline succeeds.',
      ),
    });
  });

  it.each([
    [121, 'DocumentValidationFailure'],
    [11000, 'DuplicateKey'],
  ])(
    'says for a copy that 8.0.1 stored as a typed pipeline that documents can stay in the target, on error %d',
    async (code, codeName) => {
      const harness = makeHarness();
      harness.driver.failAggregateWith(
        new MongoServerError({ ok: 0, code, codeName, errmsg: 'The copy stopped' }),
      );
      const ops = deserializeMongoOps([
        {
          id: 'data_transform.copy guests',
          label: 'Data transform: copy guests',
          operationClass: 'data',
          name: 'copy guests',
          precheck: [],
          run: [
            {
              collection: 'users',
              command: {
                kind: 'aggregate',
                collection: 'users',
                pipeline: [{ kind: 'merge', into: 'guests' }],
              },
              meta: { target: 'mongo', storageHash: 'test', lane: 'mongo-query' },
            },
          ],
          postcheck: [],
        },
      ]);

      const result = await execute(harness, ops);

      const failure = failureFields(result.assertNotOk());
      expect(failure).toMatchObject({ meta: { mongoCode: code, collection: 'guests' } });
      expect(failure.why).toContain(
        'Documents the copy wrote before the error stay in collection guests',
      );
    },
  );

  it('gives a copy that fails for another reason the advice for any data transform', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(
      new MongoServerError({
        ok: 0,
        code: 11000,
        codeName: 'DuplicateKey',
        errmsg: 'E11000 duplicate key error',
      }),
    );

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
      }),
    ]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      message:
        'Operation data_transform.move User to members failed: MongoDB error 11000 (DuplicateKey): E11000 duplicate key error',
      why: expect.not.stringContaining('bypassDocumentValidation'),
    });
  });
});

describe("MongoMigrationRunner, a copy that fails in the Prisma contract space's migration", () => {
  it('reports a duplicate key as a concurrent change, since another command bringing the records up to date copied the document first', async () => {
    const harness = makeHarness();
    harness.driver.failCopiesWith(
      new MongoServerError({
        ok: 0,
        code: 11000,
        codeName: 'DuplicateKey',
        errmsg: 'E11000 duplicate key error',
      }),
      harness.adapter,
    );

    const result = await executeFromMigrationDirectory(
      harness,
      [
        dataTransform('move the ledger', {
          run: () =>
            rawAggregate('_prisma_migrations', [
              { $match: { type: 'ledger' } },
              { $merge: { into: 'prisma_ledger', whenMatched: 'keepExisting' } },
            ]),
        }),
      ],
      { spaceId: '_prisma', dirName: '20261214T1200_create_prisma_collections' },
    );

    expect(result.assertNotOk()).toMatchObject({ code: 'MIGRATION.CONCURRENT_CHANGE' });
  });
});

describe("MongoMigrationRunner, a copy that fails in an extension's migration", () => {
  const fail = (extra: Record<string, unknown>) =>
    new MongoServerError({
      ok: 0,
      code: 121,
      codeName: 'DocumentValidationFailure',
      errmsg: 'PlanExecutor error during aggregation :: caused by :: Document failed validation',
      ...extra,
    });
  const copy = dataTransform('move User to members', {
    run: () =>
      rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }]),
  });
  const whyOf = async (error: MongoServerError) => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(error);
    const result = await executeFromMigrationDirectory(harness, [copy], {
      dirName: '20261201T0000_audit',
      spaceId: 'audit',
    });
    return failureFields(result.assertNotOk()).why;
  };

  it('says where the pipeline is when it prints the query for the documents that do not fit', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(fail({}));
    const result = await executeFromMigrationDirectory(
      harness,
      [
        dataTransform('move User to members', {
          run: () => rawAggregate('users', [{ $unset: '_id' }, { $out: 'members' }]),
        }),
      ],
      { dirName: '20261201T0000_audit', spaceId: 'audit' },
    );
    expect(failureFields(result.assertNotOk()).why).toMatch(
      /Document failed validation\. To find the documents that do not fit, in mongosh run the copy's pipeline, which is in the migration's ops\.json, on collection users without its last stage, .* Fix the documents the copy reads so they fit the validator; then run the command again\./,
    );
  });

  it('names no migration.ts, and says to fix the documents in the database', async () => {
    expect([
      await whyOf(fail({})),
      await whyOf(
        fail({
          errInfo: { failingDocumentId: new ObjectId('6650a1b2c3d4e5f6a7b8c9d0'), details: {} },
        }),
      ),
      await whyOf(
        new MongoServerError({
          ok: 0,
          code: 11000,
          codeName: 'DuplicateKey',
          errmsg: 'E11000 duplicate key error',
        }),
      ),
    ]).toEqual([
      'MongoDB error 121 (DocumentValidationFailure): Document failed validation. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. This migration belongs to an extension, so only a new version of the extension can change its operations. Fix the documents the copy reads so they fit the validator; then run the command again. The operations that ran before the failure stay applied.',
      'MongoDB error 121 (DocumentValidationFailure): Document failed validation. The rejected document has _id ObjectId("6650a1b2c3d4e5f6a7b8c9d0"): find it with db.getCollection("users").find({ _id: ObjectId("6650a1b2c3d4e5f6a7b8c9d0") }) in mongosh. Documents the copy wrote before the error stay in collection members, and the copy runs again on a re-run. This migration belongs to an extension, so only a new version of the extension can change its operations. Fix that document in its source so it fits the validator; then run the command again. The operations that ran before the failure stay applied.',
      'Documents the copy wrote before the error stay in collection members. This migration belongs to an extension, so only a new version of the extension can change its operations. Fix what MongoDB names in the database. Then run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a copy in a dataTransform, runs again. The operations that ran before the failure stay applied.',
    ]);
  });
});
