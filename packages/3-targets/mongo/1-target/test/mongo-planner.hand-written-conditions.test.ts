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

interface PlanInput {
  readonly from: ReturnType<typeof users> | null;
  readonly to: ReturnType<typeof users>;
  readonly live: Partial<
    Pick<MongoSchemaValidator, 'jsonSchema' | 'otherConditions' | 'validationAction'>
  >;
}

function planned(input: PlanInput, policy = ALL_CLASSES_POLICY) {
  return new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract: input.to,
    schema: new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'users',
          validator: new MongoSchemaValidator({
            jsonSchema: {},
            validationLevel: 'strict',
            validationAction: 'error',
            ...input.live,
          }),
        }),
      ],
      { fromDatabase: true },
    ),
    policy,
    fromContract: input.from,
    origin: null,
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
}

function plan(input: PlanInput) {
  const result = planned(input);
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  return {
    labels: result.plan.operations.map((operation) => Reflect.get(operation, 'label')),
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

describe('MongoMigrationPlanner, a validator with conditions no contract has', () => {
  it('names a condition beside the $jsonSchema in the label, and warns with a line that puts it back', () => {
    expect(
      plan({ from: current, to: current, live: { jsonSchema: ours, otherConditions: { $expr } } }),
    ).toMatchObject({
      labels: ['Update validator on users (removes a condition the contract does not have: $expr)'],
      warnings: [
        {
          kind,
          summary:
            'The validator change of collection "users" removes a condition the contract does not have: $expr',
          command:
            'db.runCommand({"collMod":"users","validator":{...db.getCollectionInfos({"name":"users"},{"bsonRegExp":true})[0].options.validator,"$expr":{"$ne":["$owner",ObjectId("64b000000000000000000001")]}}})',
        },
      ],
    });
  });

  it.each([
    ['warn', ' So afterwards MongoDB can refuse writes that it let through before.'],
    ['error', undefined],
  ] as const)(
    'says what the line does not restore, for validationAction %s',
    (validationAction, text) => {
      const result = planned({
        from: current,
        to: current,
        live: { jsonSchema: ours, otherConditions: { $expr }, validationAction },
      });
      if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
      const why = result.warnings?.find((warning) => warning.kind === kind)?.why?.split('\n');
      expect(why?.slice(2)).toEqual([
        'Before you run it, check that it names the fields that the documents have after the change.',
        ...(text === undefined
          ? []
          : [
              `The change also sets validationAction from "warn" to "error", and the line doesn't set it back.${text}`,
            ]),
      ]);
    },
  );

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
            'db.runCommand({"collMod":"users","validator":{...db.getCollectionInfos({"name":"users"},{"bsonRegExp":true})[0].options.validator,"$expr":{"$ne":["$owner",ObjectId("64b000000000000000000001")]}}})',
        },
      ],
    });
  });

  it("changes nothing when the contract gives the collection to somebody else with 'external'", () => {
    const external = users('external', { control: 'external' });
    const nothing = plan({
      from: current,
      to: external,
      live: { jsonSchema: ours, otherConditions: { $expr } },
    });
    expect(nothing).toEqual({ labels: [], warnings: [] });
  });

  describe('in a plan of db init, which only adds', () => {
    const additive = { allowedOperationClasses: ['additive'] } as const;

    it.each([
      ['beside the $jsonSchema of the contract', current, { jsonSchema: ours }],
      ['where the contract has no validator', users('none', {}), {}],
    ])('stays %s', (_where, to, live) => {
      const result = planned(
        { from: null, to, live: { ...live, otherConditions: { $expr } } },
        additive,
      );
      if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
      expect({ operations: result.plan.operations, warnings: result.warnings ?? [] }).toEqual({
        operations: [],
        warnings: [],
      });
    });

    it('does not hide that the $jsonSchema differs', () => {
      const live = { jsonSchema: jsonSchema([]), otherConditions: { $expr } };
      expect(planned({ from: null, to: current, live }, additive)).toMatchObject({
        kind: 'failure',
        conflicts: [{ kind: 'MIGRATION.POLICY_VIOLATION', refusedOperationClass: 'widening' }],
      });
    });
  });

  it('does not take a validator without a $jsonSchema as proof that a field was not stored', () => {
    expect(plan({ from: null, to: current, live: { otherConditions: { $expr } } }).labels).toEqual([
      'Update validator on users (added: _id, name; removes a condition the contract does not have: $expr)',
    ]);
  });
});
