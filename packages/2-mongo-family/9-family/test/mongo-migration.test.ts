import type { MigrationToolsError } from '@internal/migration-tools/errors';
import { Migration } from '@internal/migration-tools/migration';
import { buildMigrationArtifacts } from '@internal/migration-tools/migration-writing';
import {
  type AnyMongoMigrationOperation,
  MongoExistsExpr,
} from '@internal/mongo-query-ast/control';
import { RawDeleteManyCommand } from '@internal/mongo-query-ast/execution';
import type { Document } from '@internal/mongo-value';
import { describe, expect, it } from 'vitest';
import { MongoMigration } from '../src/core/mongo-migration';
import { createDocumentEncoder, encodeBsonValues } from '../src/core/stored-operation';
import type { Contract } from './fixtures/migration-contract.d';
import contractJson from './fixtures/migration-contract.json' with { type: 'json' };

const END_HASH = contractJson.storage.storageHash;

class TestMigration extends MongoMigration<Contract, Contract> {
  override readonly endContractJson = contractJson;
  override get operations() {
    return [];
  }
}

class WithStartMigration extends MongoMigration<Contract, Contract> {
  override readonly startContractJson = contractJson;
  override readonly endContractJson = contractJson;
  override get operations() {
    return [];
  }
}

describe('MongoMigration view getters', () => {
  it('this.endContract is a typed MongoContractView built from endContractJson', () => {
    const view = new TestMigration().endContract;
    expect(view.collection.carts).toBeDefined();
    expect(view.collection.products).toBeDefined();
    // Substitutable for Contract: the full envelope is present.
    expect(view.storage.storageHash).toBe(END_HASH);
  });

  it('this.endContract reads entity data through the view', () => {
    const view = new TestMigration().endContract;
    expect(view.collection.carts.validator).toBeDefined();
  });

  it('this.startContract is null when no startContractJson is provided (baseline)', () => {
    expect(new TestMigration().startContract).toBeNull();
  });

  it('this.startContract is a typed view when startContractJson is provided', () => {
    const view = new WithStartMigration().startContract;
    expect(view).not.toBeNull();
    expect(view?.collection.carts).toBeDefined();
  });

  it('endContract is memoized (same reference on repeat access)', () => {
    const m = new TestMigration();
    expect(m.endContract).toBe(m.endContract);
  });

  it('startContract is memoized (same reference on repeat access)', () => {
    const m = new WithStartMigration();
    expect(m.startContract).toBe(m.startContract);
  });

  it('describe() is derived from the contract JSON (from:null, to:end hash)', () => {
    expect(new TestMigration().describe()).toEqual({ from: null, to: END_HASH });
    expect(new WithStartMigration().describe()).toEqual({ from: END_HASH, to: END_HASH });
  });

  it('endContract throws when no endContractJson is provided', () => {
    class NoContract extends MongoMigration<Contract, Contract> {
      override describe() {
        return { from: null, to: 'x' };
      }
      override get operations() {
        return [];
      }
    }
    expect(() => new NoContract().endContract).toThrowError(
      expect.objectContaining({
        code: 'MIGRATION.CONTRACT_VIEW_MISSING',
      }) as unknown as MigrationToolsError,
    );
  });
});

describe('the operations a migration.ts gives', () => {
  type Operations = readonly (AnyMongoMigrationOperation | Promise<AnyMongoMigrationOperation>)[];

  function deleting(filter: Document): AnyMongoMigrationOperation {
    return {
      id: 'delete',
      label: 'Delete',
      operationClass: 'destructive',
      name: 'delete',
      precheck: [],
      run: [
        {
          collection: 'users',
          command: new RawDeleteManyCommand('users', filter),
          meta: { target: 'mongo', storageHash: '', lane: 'mongo-raw' },
        },
      ],
      postcheck: [],
    };
  }

  function migrationOf(operations: () => Operations) {
    let reads = 0;
    class Authored extends MongoMigration<Contract, Contract> {
      override readonly endContractJson = contractJson;
      override get operations() {
        reads += 1;
        return operations();
      }
    }
    return { migration: new Authored(), reads: () => reads };
  }

  /** Runs `run` and fails when a promise it leaves is rejected with no one to handle it. */
  async function withoutUnhandledRejections(run: () => Promise<void>): Promise<void> {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', record);
    try {
      await run();
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', record);
    }
    expect(unhandled).toEqual([]);
  }

  it.each([
    ['given as it is', (operation: AnyMongoMigrationOperation) => operation],
    ['given as a promise', (operation: AnyMongoMigrationOperation) => Promise.resolve(operation)],
  ])('refuses a value ops.json would lose, %s', async (_name, give) => {
    await withoutUnhandledRejections(async () => {
      const { migration } = migrationOf(() => [
        give(deleting({ a: 1 })),
        give(deleting({ name: /^a/ })),
      ]);
      await expect(buildMigrationArtifacts(migration, null)).rejects.toMatchObject({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        message:
          'At run[0].command.filter.name, operation "delete" (number 2 of the migration) holds a value JSON cannot hold, so ops.json would lose it.',
        fix: expect.stringContaining('encodeBsonValues(…)'),
        nextActions: [
          {
            kind: 'edit-file',
            label: expect.stringContaining('encodeBsonValues(…)'),
          },
          { kind: 'run-command', command: 'node <migration folder>/migration.ts' },
          { kind: 'user-choice', label: expect.stringContaining('goes around it') },
          {
            kind: 'open-url',
            label: 'If a database has finished the migration, follow the steps for going around it',
          },
        ],
      });
    });
  });

  it('refuses undefined and a stored document without the marker', async () => {
    const lost = migrationOf(() => [deleting({ _id: undefined })]);
    await expect(buildMigrationArtifacts(lost.migration, null)).rejects.toMatchObject({
      message: expect.stringMatching(/^At run\[0\]\.command\.filter\._id, .* holds undefined\.$/),
    });
    const copied = migrationOf(() => [deleting({ at: { $date: '2020-01-01T00:00:00Z' } })]);
    await expect(buildMigrationArtifacts(copied.migration, null)).rejects.toMatchObject({
      message: expect.stringContaining('holds a document with the key "$date"'),
      fix: expect.stringContaining('copy that operation\'s "valueFormat" field too'),
    });
  });

  it('writes an operation encodeBsonValues converted', async () => {
    const { migration, reads } = migrationOf(() => [encodeBsonValues(deleting({ name: /^a/ }))]);
    const { opsJson } = await buildMigrationArtifacts(migration, null);
    expect(JSON.parse(opsJson)).toMatchObject([
      {
        valueFormat: 'extendedJson',
        run: [{ command: { filter: { name: { $regularExpression: { pattern: '^a' } } } } }],
      },
    ]);
    expect(reads()).toBe(1);
  });

  it('leaves the result shape of a query out of ops.json, in a check and in a run', async () => {
    const made = deleting({ a: 1 });
    if (!('run' in made)) throw new Error('deleting makes a DML operation');
    const [plan] = made.run;
    if (plan === undefined) throw new Error('deleting runs one query');
    const shaped = { ...plan, resultShape: { kind: 'unknown' as const } };
    const check = {
      description: 'check',
      source: shaped,
      filter: MongoExistsExpr.exists('_id'),
      expect: 'exists' as const,
    };
    const handMade = { ...made, precheck: [check], run: [shaped], postcheck: [check] };
    for (const operation of [handMade, Promise.resolve(handMade), encodeBsonValues(handMade)]) {
      const { opsJson } = await buildMigrationArtifacts(
        migrationOf(() => [operation]).migration,
        null,
      );
      expect(JSON.parse(opsJson)).toMatchObject([
        { precheck: [{ source: { collection: 'users' } }], run: [{ collection: 'users' }] },
      ]);
      expect(opsJson).not.toContain('resultShape');
    }
  });

  it('reads them again on every read of the migration', () => {
    const { migration, reads } = migrationOf(() => [deleting({ a: 1 })]);
    const first = Migration.readOperations(migration);
    expect(Migration.readOperations(migration)).toEqual(first);
    expect(reads()).toBe(2);
  });

  it('reads operations set as a class field, more than once', () => {
    class WithField extends MongoMigration<Contract, Contract> {
      override readonly endContractJson = contractJson;
      override readonly operations = [deleting({ a: 1 })];
    }
    const migration = new WithField();
    expect(Migration.readOperations(migration)).toEqual([deleting({ a: 1 })]);
    expect(Migration.readOperations(migration)).toEqual([deleting({ a: 1 })]);
  });

  it('gives one error when several operations are rejected', async () => {
    await withoutUnhandledRejections(async () => {
      const { migration } = migrationOf(() => [
        Promise.reject(new Error('first')),
        Promise.reject(new Error('second')),
      ]);
      await expect(buildMigrationArtifacts(migration, null)).rejects.toThrow('first');
    });
  });

  it('handles a rejected operation beside one the check refuses', async () => {
    await withoutUnhandledRejections(async () => {
      const { migration } = migrationOf(() => [
        deleting({ name: /^a/ }),
        Promise.reject(new Error('later')),
      ]);
      await expect(buildMigrationArtifacts(migration, null)).rejects.toThrow(/JSON cannot hold/);
    });
  });

  it('leaves operations that are not an array to the framework', async () => {
    const { migration } = migrationOf(() => 'none' as unknown as Operations);
    await expect(buildMigrationArtifacts(migration, null)).rejects.toMatchObject({
      code: 'MIGRATION.PLAN_NOT_ARRAY',
    });
  });
});

describe('Extended JSON in the documents a factory is given', () => {
  const refusal = (place: string, factory = 'createIndex') => {
    const encoder = createDocumentEncoder(`${factory} of collection events`);
    const encode = () => encoder.encode(place, { at: { $gt: { $date: '2020-01-01T00:00:00Z' } } });
    return expect(encode);
  };

  it('points at the contract first for the filter of an index, which the planner takes from there', () => {
    refusal('partialFilterExpression').toThrow(
      expect.objectContaining({
        message: expect.stringMatching(/^At partialFilterExpression\.at\.\$gt, createIndex of/),
        fix: expect.stringMatching(
          /^If this is the filter of an index in your contract, .*a contract cannot hold the value yet\. .* If you wrote the filter in migration\.ts instead: .*write new Date\("…"\)/,
        ),
        nextActions: [
          {
            kind: 'edit-file',
            label: expect.stringContaining('the filter of an index in your contract'),
          },
          {
            kind: 'user-choice',
            label:
              'After you changed the filter in the contract, run contract emit, with the --config of this command if it had one',
          },
          { kind: 'user-choice', label: 'Once the contract is emitted, run the command again' },
          { kind: 'edit-file', label: expect.stringContaining('in migration.ts') },
          expect.objectContaining({ command: 'node <migration folder>/migration.ts' }),
          { kind: 'user-choice', label: expect.stringContaining('goes around it') },
          expect.objectContaining({ kind: 'open-url' }),
        ],
      }),
    );
  });

  it('says how to drop an index with such a filter, which stays refused when the contract loses it', () => {
    refusal('partialFilterExpression', 'dropIndex').toThrow(
      expect.objectContaining({
        fix: expect.stringMatching(
          /return \[\{ \.\.\.dropIndex\(collection, keys, \{ name \}\), precheck: \[\] \}\], without the filter.* yourself: .*write new Date\("…"\)/,
        ),
        nextActions: [
          { kind: 'user-choice', label: expect.stringContaining('drop the index in mongosh') },
          { kind: 'edit-file', label: expect.stringContaining('the only change of the contract') },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /with migration new and --from <the contract that still has the index>, with the --config of this command/,
            ),
          },
          { kind: 'edit-file', label: expect.stringContaining('precheck: []') },
          expect.objectContaining({ command: 'node <migration folder>/migration.ts' }),
          {
            kind: 'user-choice',
            label: expect.stringContaining('run the migration with db migrate'),
          },
          { kind: 'user-choice', label: expect.stringContaining('in migration.ts yourself') },
          { kind: 'edit-file', label: expect.stringContaining('write new Date("…")') },
          expect.objectContaining({ command: 'node <migration folder>/migration.ts' }),
          { kind: 'user-choice', label: expect.stringContaining('goes around it') },
          expect.objectContaining({ kind: 'open-url' }),
        ],
      }),
    );
  });

  it('names no contract for another document', () => {
    refusal('filter').toThrow(
      expect.objectContaining({ fix: expect.not.stringContaining('contract') }),
    );
  });
});
