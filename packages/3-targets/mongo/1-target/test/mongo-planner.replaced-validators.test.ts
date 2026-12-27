import {
  MongoSchemaCollection,
  MongoSchemaIR,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';
import {
  ALL_CLASSES_POLICY,
  type CollectionSpec,
  contract,
  jsonSchema,
  renameModel,
} from './mongo-statement-fixtures';

const $expr = { $ne: ['$owner', new ObjectId('64b000000000000000000001')] };

function users(seed: string, spec: CollectionSpec, model = 'User', collection = 'users') {
  return contract(
    seed,
    { [model]: { collection, fields: ['_id', 'name'] } },
    { [collection]: spec },
  );
}

const kind = 'MIGRATION.VALIDATOR_CONDITION_REMOVED';

function plan(input: {
  readonly from: ReturnType<typeof users> | null;
  readonly to: ReturnType<typeof users>;
  readonly live: Partial<Pick<MongoSchemaValidator, 'jsonSchema' | 'otherConditions'>>;
  readonly liveName?: string;
  readonly fromDatabase?: boolean;
  readonly statements?: Parameters<MongoMigrationPlanner['plan']>[0]['statements'];
}) {
  const result = new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract: input.to,
    schema: new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: input.liveName ?? 'users',
          validator: new MongoSchemaValidator({
            jsonSchema: {},
            ...input.live,
            validationLevel: 'strict',
            validationAction: 'error',
          }),
        }),
      ],
      { fromDatabase: input.fromDatabase ?? true },
    ),
    policy: ALL_CLASSES_POLICY,
    fromContract: input.from,
    origin: null,
    statements: input.statements ?? [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  return {
    labels: result.plan.operations.map((operation) => Reflect.get(operation, 'label')),
    whys: (result.warnings ?? []).flatMap(({ kind: code, why }) =>
      code === kind ? [why ?? ''] : [],
    ),
    warnings: (result.warnings ?? [])
      .filter((warning) => warning.kind === kind)
      .map(({ kind: code, summary, why }) => ({
        kind: code,
        summary,
        command: why?.split('\n')[1],
      })),
  };
}

const ours = jsonSchema(['name']);
const current = users('current', { required: ['name'] });

describe('MongoMigrationPlanner, a validator with a part no contract has', () => {
  it('names a condition beside the $jsonSchema in the label, and warns with the whole validator', () => {
    expect(
      plan({ from: current, to: current, live: { jsonSchema: ours, otherConditions: { $expr } } }),
    ).toMatchObject({
      labels: ['Update validator on users (removes a condition the contract does not have: $expr)'],
      warnings: [
        {
          kind,
          summary:
            'The validator change of collection "users" removes a condition the contract does not have: $expr',
          command: `db.runCommand({"collMod":"users","validator":{"$jsonSchema":${JSON.stringify(ours)},"$expr":{"$ne":["$owner",ObjectId("64b000000000000000000001")]}},"validationLevel":"strict","validationAction":"error"})`,
        },
      ],
    });
  });

  it('removes a validator without a $jsonSchema when the contract has none', () => {
    const none = users('none', {});
    expect(plan({ from: none, to: none, live: { otherConditions: { $expr } } })).toMatchObject({
      labels: ['Remove validator on users (removes a condition the contract does not have: $expr)'],
      warnings: [
        {
          kind,
          summary:
            'The validator change of collection "users" removes a condition the contract does not have: $expr',
          command:
            'db.runCommand({"collMod":"users","validator":{"$expr":{"$ne":["$owner",ObjectId("64b000000000000000000001")]}},"validationLevel":"strict","validationAction":"error"})',
        },
      ],
    });
  });

  it.each([
    ['a contract the database is at that has another', users('none', {})],
    ['no contract the database is at', null],
  ])('warns for a $jsonSchema of unknown origin, with %s', (_name, from) => {
    expect(
      plan({ from, to: current, live: { jsonSchema: { bsonType: 'object' } } }).warnings,
    ).toMatchObject([
      {
        summary:
          'The validator change of collection "users" removes a $jsonSchema that is in no contract Prisma can read',
      },
    ]);
  });

  it('does not warn for the $jsonSchema of the contract the database is at, also in a renamed collection', () => {
    const next = users('next', { jsonSchema: { ...ours, description: 'next' } });
    expect(plan({ from: current, to: next, live: { jsonSchema: ours } }).warnings).toEqual([]);
    const renamed = users(
      'renamed',
      { jsonSchema: { ...ours, description: 'next' } },
      'Member',
      'members',
    );
    const afterRename = plan({
      from: current,
      to: renamed,
      live: { jsonSchema: ours },
      statements: [renameModel('User', 'Member')],
    });
    expect(afterRename.labels).toEqual([
      'Rename collection users to members',
      'Update validator on members',
    ]);
    expect(afterRename.warnings).toEqual([]);
    const alreadyRenamed = plan({
      from: current,
      to: users('mapped', { jsonSchema: { ...ours, description: 'next' } }, 'User', 'members'),
      live: { jsonSchema: ours },
      liveName: 'members',
    });
    expect(alreadyRenamed.labels).toEqual(['Update validator on members']);
    expect(alreadyRenamed.warnings).toEqual([]);
  });

  it('says which name the collection has before the plan renames it', () => {
    const { whys } = plan({
      from: current,
      to: users('renamed', { required: ['name'] }, 'Member', 'members'),
      live: { jsonSchema: ours, otherConditions: { $expr } },
      statements: [renameModel('User', 'Member')],
    });
    expect(whys).toEqual([
      expect.stringContaining('Until the change renames it, the collection is "users".'),
    ]);
    expect(whys[0]?.split('\n')[3]).toBe(
      'db.runCommand({"collMod":"members","validator":{...db.getCollectionInfos({"name":"members"})[0].options.validator,"$expr":{"$ne":["$owner",ObjectId("64b000000000000000000001")]}}})',
    );
  });

  it("changes nothing when the contract gives the collection to somebody else with 'external'", () => {
    const external = users('external', { control: 'external' });
    const planned = plan({
      from: current,
      to: external,
      live: { jsonSchema: ours, otherConditions: { $expr } },
    });
    expect(planned).toEqual({ labels: [], whys: [], warnings: [] });
  });

  it('does not warn when the plan starts from a contract', () => {
    expect(
      plan({
        from: null,
        to: current,
        live: { jsonSchema: { bsonType: 'object' } },
        fromDatabase: false,
      }).warnings,
    ).toEqual([]);
  });

  it('does not take a validator without a $jsonSchema as proof that a field was not stored', () => {
    expect(plan({ from: null, to: current, live: { otherConditions: { $expr } } }).labels).toEqual([
      'Update validator on users (added: _id, name; removes a condition the contract does not have: $expr)',
    ]);
  });
});
