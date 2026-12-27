import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import {
  ListIndexesCommand,
  MongoAndExpr,
  MongoExistsExpr,
  MongoFieldFilter,
  type MongoMigrationCheck,
} from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import { collMod } from '../src/core/migrations/migration-factories';
import { handWrittenConditionsFailure } from '../src/core/migrations/mongo-hand-written-conditions';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';

const $jsonSchema = { bsonType: 'object' };
const rule = { $expr: { $ne: ['$name', 'root'] } };
const collation = { locale: 'en', strength: 2 };
const MIGRATE_ONLY: DatabasePolicies = { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] };

/** What the look before the run says of one pending migration that would remove a rule, planned from the contract `from`. */
async function lookAt(input: {
  readonly from: string;
  readonly signature: string | null;
  readonly validator?: Record<string, unknown>;
  readonly policies?: DatabasePolicies;
  readonly postcheck?: readonly MongoMigrationCheck[];
}) {
  const { from, signature, validator = { $jsonSchema, ...rule }, policies } = input;
  const operation = collMod('users', { validator: { $jsonSchema } });
  const deps = {
    inspectionExecutor: {
      listCollections: async () => [{ name: 'users', options: { validator, collation } }],
      listIndexes: async () => [{ name: 'name_1', collation }],
    },
    prismaCollectionOps: {
      readSignature: async () =>
        signature === null ? null : { storageHash: signature, profileHash: 'p', invariants: [] },
    },
  } as unknown as MongoRunnerDependencies;
  return handWrittenConditionsFailure(
    deps,
    [
      {
        plan: {
          targetId: 'mongo',
          spaceId: 'app',
          destination: { storageHash: 'to' },
          operations: JSON.parse(
            serializeMongoOps([
              { ...operation, postcheck: input.postcheck ?? operation.postcheck },
            ]),
          ),
        },
        migrationEdges: [
          { dirName: '001_change', migrationHash: 'm', from, to: 'to', operationCount: 1 },
        ],
      },
    ],
    policies,
  );
}

describe('the look for hand-written conditions before a run', () => {
  it('names the rule when the signature is where the plan starts', async () => {
    const failure = await lookAt({ from: 'start', signature: 'start' });
    expect(failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringMatching(/^The failed apply changed nothing\.\nCollection users:/),
      meta: { databaseUnchanged: true, removedConditions: [{ conditions: ['$expr'] }] },
    });
  });

  it('reports a signature that has moved since the plan was made, and not the rule', async () => {
    const failure = await lookAt({ from: 'start', signature: 'elsewhere' });
    expect(failure).toMatchObject({
      code: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
      meta: { databaseUnchanged: true, failingSpace: 'app', expectedOriginStorageHash: 'start' },
    });
    expect(failure?.why).not.toContain('$expr');
  });

  it('leaves a moved signature to the run when there is no rule to remove', async () => {
    const input = { from: 'start', signature: 'elsewhere', validator: { $jsonSchema } };
    expect(await lookAt(input)).toBeUndefined();
  });

  it('takes an operation as done when its index check holds for an index with the collation of its collection', async () => {
    const postcheck = [
      {
        description: 'the index has no collation of its own',
        source: new ListIndexesCommand('users'),
        filter: MongoAndExpr.of([
          MongoFieldFilter.eq('name', 'name_1'),
          MongoExistsExpr.notExists('collation'),
        ]),
        expect: 'exists' as const,
      },
    ];
    expect(await lookAt({ from: 'start', signature: 'start', postcheck })).toBeUndefined();
  });

  it.each([
    [
      'db sign',
      undefined,
      /adopt it with db sign.*Otherwise go on as follows\.\nCollection users:/,
    ],
    [
      'a report, where the policies forbid db sign',
      MIGRATE_ONLY,
      /report it to whoever owns the database.*Otherwise go on as follows\.\nCollection users:/,
    ],
  ])(
    'advises %s before the rule on a database without a signature',
    async (_name, policies, text) => {
      const failure = await lookAt({
        from: EMPTY_CONTRACT_HASH,
        signature: null,
        ...(policies === undefined ? {} : { policies }),
      });
      expect(failure?.code).toBe('MIGRATION.PRECHECK_FAILED');
      expect(failure?.why).toMatch(
        /^The failed apply changed nothing\. The database has no contract signature\./,
      );
      expect(failure?.why).toMatch(text);
    },
  );
});
