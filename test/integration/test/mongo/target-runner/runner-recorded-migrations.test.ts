import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import type { PrismaCollectionOperations } from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { MongoCollection } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import {
  createCollection,
  createIndex,
  dataTransform,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  setValidation,
} from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { MongoClient, MongoNetworkError } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contract, useStatementsDatabase } from './runner-statements-fixtures';

const EXTENSION_SPACE = 'cipherstash';
const START = 'start';
const FIRST = 'first';
const SECOND = 'second';
const THIRD = 'third';

function usersSchema(...optional: readonly string[]) {
  return {
    bsonType: 'object',
    required: ['_id', 'name'],
    properties: {
      _id: {},
      name: { bsonType: 'string' },
      ...Object.fromEntries(optional.map((field) => [field, { bsonType: 'int' }])),
    },
    additionalProperties: false,
  };
}

const validation = {
  validationLevel: 'strict',
  validationAction: 'error',
  checkDocuments: true,
} as const;

function contractWith(storageHash: string, optional: readonly string[]) {
  return contract(
    storageHash,
    {},
    {
      users: new MongoCollection({
        validator: {
          jsonSchema: usersSchema(...optional),
          validationLevel: 'strict',
          validationAction: 'error',
        },
      }),
    },
  );
}

/** A transform without a check, so every run of it counts. */
function countRun(name: string, invariantId?: string) {
  return dataTransform(`count-${name}`, {
    ...(invariantId === undefined ? {} : { invariantId }),
    run: () => rawUpdateMany('counters', {}, { $inc: { [name]: 1 } }),
  });
}

interface MigrationOnDisk {
  readonly name: string;
  readonly from: string;
  readonly to: string;
  readonly operations: readonly AnyMongoMigrationOperation[];
}

const first: MigrationOnDisk = {
  name: '001_first',
  from: START,
  to: FIRST,
  operations: [
    setValidation('users', usersSchema('a'), validation),
    countRun('first', 'counted-first'),
  ],
};

const UNIQUE_NAMES = createIndex('users', [{ field: 'name', direction: 1 }], {
  name: 'name_unique',
  unique: true,
});

/** Fills a field the first migration's validator does not name, then stops while two users share a name. */
const second: MigrationOnDisk = {
  name: '002_second',
  from: FIRST,
  to: SECOND,
  operations: [
    setValidation('users', usersSchema('a', 'b'), validation),
    dataTransform('fill-b', {
      check: { source: () => rawAggregate('users', [{ $match: { b: { $exists: false } } }]) },
      run: () => rawUpdateMany('users', { b: { $exists: false } }, { $set: { b: 1 } }),
    }),
    countRun('second'),
    UNIQUE_NAMES,
  ],
};

const third: MigrationOnDisk = {
  name: '003_third',
  from: SECOND,
  to: THIRD,
  operations: [setValidation('users', usersSchema('a', 'b', 'c'), validation), countRun('third')],
};

const FIELDS_AT: Readonly<Record<string, readonly string[]>> = {
  [FIRST]: ['a'],
  [SECOND]: ['a', 'b'],
  [THIRD]: ['a', 'b', 'c'],
};

const MIGRATE_ONLY: DatabasePolicies = { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] };

describe('a run of several migrations', { timeout: timeouts.spinUpMongoMemoryServer }, () => {
  const dbName = 'recorded_migrations';
  const { db, uri } = useStatementsDatabase(dbName);
  const adapter = new MongoControlAdapterImpl();
  let client: MongoClient;
  let driver: MongoControlDriver;

  beforeAll(async () => {
    client = new MongoClient(uri());
    await client.connect();
    driver = new MongoControlDriver(client.db(dbName), client);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
  });

  beforeEach(async () => {
    await db().createCollection('users', {
      validator: { $jsonSchema: usersSchema() },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    await db()
      .collection('users')
      .insertMany([{ name: 'ada' }, { name: 'ada' }]);
    await db().collection('counters').insertOne({});
  });

  const sign = (storageHash: string, space: string = APP_SPACE_ID) =>
    adapter.initSignature(driver, space, { storageHash, profileHash: 'p1' });

  const moveSignature = (from: string, to: string) =>
    adapter.updateSignature(
      driver,
      APP_SPACE_ID,
      { storageHash: from },
      { storageHash: to, profileHash: 'p1' },
    );

  /** Applies `migrations` as one run, planned from the contract the first starts at. */
  async function run(
    migrations: readonly MigrationOnDisk[],
    options: {
      readonly space?: string;
      readonly unsigned?: boolean;
      readonly destinationFields?: readonly string[];
      readonly policies?: DatabasePolicies;
      readonly override?: (
        operations: PrismaCollectionOperations,
      ) => Partial<PrismaCollectionOperations>;
    } = {},
  ) {
    const space = options.space ?? APP_SPACE_ID;
    const from = migrations[0]?.from ?? '';
    const to = migrations.at(-1)?.to ?? '';
    const dependencies = adapter.createRunnerDependencies(driver);
    const { prismaCollectionOps } = dependencies;
    const completed: string[] = [];
    const result = await new MongoMigrationRunner({
      ...dependencies,
      prismaCollectionOps: {
        ...prismaCollectionOps,
        ...options.override?.(prismaCollectionOps),
      },
    }).execute({
      plan: {
        targetId: 'mongo',
        spaceId: space,
        origin: options.unsigned ? null : { storageHash: from },
        destination: { storageHash: to },
        operations: JSON.parse(serializeMongoOps(migrations.flatMap((m) => m.operations))),
        providedInvariants: migrations.some(({ name }) => name === first.name)
          ? ['counted-first']
          : [],
      },
      migrationEdges: migrations.map((migration) => ({
        dirName: migration.name,
        migrationHash: `hash-${migration.name}`,
        from: options.unsigned && migration.from === from ? EMPTY_CONTRACT_HASH : migration.from,
        to: migration.to,
        operationCount: migration.operations.length,
      })),
      destinationContract: contractWith(to, options.destinationFields ?? FIELDS_AT[to] ?? []),
      policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
      frameworkComponents: [],
      strictVerification: false,
      callbacks: { onOperationComplete: ({ id }) => completed.push(id) },
      ...(options.policies === undefined ? {} : { policiesInForce: options.policies }),
    });
    return { result, completed };
  }

  function outcome({ result }: Awaited<ReturnType<typeof run>>) {
    return result.ok ? 'ok' : result.failure.code;
  }

  function whyOf({ result }: Awaited<ReturnType<typeof run>>): string {
    return result.ok ? '' : (result.failure.why ?? '');
  }

  async function state(space: string = APP_SPACE_ID) {
    const signature = await adapter.readSignature(driver, space);
    const { _id, ...counts } = (await db().collection('counters').findOne()) ?? {};
    return {
      signature: signature?.storageHash ?? null,
      invariants: signature?.invariants ?? [],
      ledger: (await adapter.readLedger(driver, space)).map(({ migrationName }) => migrationName),
      counts,
    };
  }

  const fixNames = () =>
    db()
      .collection('users')
      .updateOne({ name: 'ada' }, { $set: { name: 'b' } });

  it.each([
    ['the application', APP_SPACE_ID],
    ['an extension', EXTENSION_SPACE],
  ])('goes on at the migration that stopped, in the space of %s', async (_name, space) => {
    await sign(START, space);

    const stopped = await run([first, second], { space });

    expect({ outcome: outcome(stopped), ...(await state(space)) }).toEqual({
      outcome: 'MIGRATION.EXECUTION_FAILED',
      signature: FIRST,
      invariants: ['counted-first'],
      ledger: ['001_first'],
      counts: { first: 1, second: 1 },
    });

    await fixNames();
    const finished = await run([second], { space });

    expect({ outcome: outcome(finished), ...(await state(space)) }).toEqual({
      outcome: 'ok',
      signature: SECOND,
      invariants: ['counted-first'],
      ledger: ['001_first', '002_second'],
      counts: { first: 1, second: 2 },
    });
  });

  it('records the two finished ones of three when the third stops', async () => {
    await sign(START);
    await fixNames();
    const stopping: MigrationOnDisk = {
      ...third,
      operations: [
        ...third.operations,
        createIndex('users', [{ field: 'a', direction: 1 }], { name: 'a_unique', unique: true }),
      ],
    };

    const stopped = await run([first, second, stopping]);

    expect({ outcome: outcome(stopped), ...(await state()) }).toEqual({
      outcome: 'MIGRATION.EXECUTION_FAILED',
      signature: SECOND,
      invariants: ['counted-first'],
      ledger: ['001_first', '002_second'],
      counts: { first: 1, second: 1, third: 1 },
    });
    expect(whyOf(stopped)).toContain(
      'Migrations "001_first" and "002_second" finished and are recorded, so the next run starts at migration "003_third".',
    );

    await db()
      .collection('users')
      .updateOne({ name: 'b' }, { $set: { a: 1 } });
    const finished = await run([stopping]);

    expect({ outcome: outcome(finished), ...(await state()) }).toEqual({
      outcome: 'ok',
      signature: THIRD,
      invariants: ['counted-first'],
      ledger: ['001_first', '002_second', '003_third'],
      counts: { first: 1, second: 1, third: 2 },
    });
  });

  it('records the migrations before the last when the schema verification stops the run', async () => {
    await sign(START);
    await fixNames();

    const stopped = await run([first, second], { destinationFields: ['a', 'b', 'lacking'] });

    expect({ outcome: outcome(stopped), ...(await state()) }).toEqual({
      outcome: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      signature: FIRST,
      invariants: ['counted-first'],
      ledger: ['001_first'],
      counts: { first: 1, second: 1 },
    });

    const finished = await run([second]);

    expect({ outcome: outcome(finished), ...(await state()) }).toEqual({
      outcome: 'ok',
      signature: SECOND,
      invariants: ['counted-first'],
      ledger: ['001_first', '002_second'],
      counts: { first: 1, second: 2 },
    });
  });

  describe('when the process dies', () => {
    const dies = () => Promise.reject(new MongoNetworkError('the connection dropped'));

    it.each([
      ['before the ledger entry', { writeLedgerEntries: dies }],
      ['between the ledger entry and the signature', { updateSignature: dies }],
    ])('%s, the next run finishes with one entry for each migration', async (_name, override) => {
      await sign(START);
      await fixNames();

      await expect(run([first, second], { override: () => override })).rejects.toThrow(
        'the connection dropped',
      );
      expect((await state()).signature).toBe(START);
      const finished = await run([first, second]);

      expect({ outcome: outcome(finished), ...(await state()) }).toMatchObject({
        outcome: 'ok',
        signature: SECOND,
        ledger: ['001_first', '002_second'],
      });
    });

    it('between the second ledger entry and its signature, the next run finishes with one entry for each migration', async () => {
      await sign(START);
      await fixNames();
      let writes = 0;

      const killed = run([first, second], {
        override: ({ updateSignature }) => ({
          updateSignature: (...args) => {
            writes += 1;
            return writes === 1 ? updateSignature(...args) : dies();
          },
        }),
      });
      await expect(killed).rejects.toThrow('the connection dropped');
      expect(await state()).toMatchObject({
        signature: FIRST,
        ledger: ['001_first', '002_second'],
      });
      const finished = await run([second]);

      expect({ outcome: outcome(finished), ...(await state()) }).toMatchObject({
        outcome: 'ok',
        signature: SECOND,
        ledger: ['001_first', '002_second'],
        counts: { first: 1 },
      });
    });
  });

  describe('beside another run', () => {
    it('refuses, before its first operation, a run planned for a database without a signature that has one by now', async () => {
      await sign(SECOND);

      const late = await run([first, second], { unsigned: true });

      expect({ outcome: outcome(late), completed: late.completed, ...(await state()) }).toEqual({
        outcome: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        completed: [],
        signature: SECOND,
        invariants: [],
        ledger: [],
        counts: {},
      });
      expect(whyOf(late)).toContain('Run the command again');
    });

    it('never moves the signature back when it is moved just before the write', async () => {
      await sign(START);
      await fixNames();

      const loser = await run([first, second], {
        override: ({ updateSignature }) => ({
          updateSignature: async (...args) => {
            await moveSignature(START, SECOND);
            return updateSignature(...args);
          },
        }),
      });

      expect({ outcome: outcome(loser), signature: (await state()).signature }).toEqual({
        outcome: 'MIGRATION.CONCURRENT_CHANGE',
        signature: SECOND,
      });
      expect(whyOf(loser)).not.toContain('the next run starts');
    });

    it('does not overwrite the first signature another run wrote', async () => {
      const loser = await run([first, second], {
        unsigned: true,
        override: ({ initSignature }) => ({
          initSignature: async (...args) => {
            await sign(SECOND);
            return initSignature(...args);
          },
        }),
      });

      expect({ outcome: outcome(loser), signature: (await state()).signature }).toEqual({
        outcome: 'MIGRATION.CONCURRENT_CHANGE',
        signature: SECOND,
      });
    });

    it('reports a change of the policies after the first migration, and does not start the second', async () => {
      await sign(START);

      const loser = await run([first, second], {
        policies: DEFAULT_DATABASE_POLICIES,
        override: ({ updateSignature }) => ({
          updateSignature: async (...args) => {
            await adapter.recordDatabasePolicies(driver, MIGRATE_ONLY, undefined);
            return updateSignature(...args);
          },
        }),
      });

      expect({
        outcome: outcome(loser),
        reason: loser.result.ok ? undefined : loser.result.failure.meta['reason'],
        ...(await state()),
      }).toEqual({
        outcome: 'MIGRATION.CONCURRENT_CHANGE',
        reason: 'databasePolicies',
        signature: FIRST,
        invariants: ['counted-first'],
        ledger: ['001_first'],
        counts: { first: 1 },
      });
      expect(whyOf(loser)).toContain(
        'Migration "001_first" finished and is recorded, so the next run starts at migration "002_second".',
      );
    });
  });

  describe('on a database without a signature', () => {
    const creates: MigrationOnDisk = {
      name: '001_items',
      from: EMPTY_CONTRACT_HASH,
      to: FIRST,
      operations: [
        createCollection('items', {
          validator: { $jsonSchema: { bsonType: 'object' } },
          validationLevel: 'strict',
          validationAction: 'error',
        }),
      ],
    };
    const { operations: _operations, ...secondMigration } = second;
    const stops: MigrationOnDisk = { ...secondMigration, operations: [UNIQUE_NAMES] };

    it('writes none, on the first run and the second, while no operation had to run', async () => {
      await db().createCollection('items', {
        validator: { $jsonSchema: { bsonType: 'object' } },
        validationLevel: 'strict',
        validationAction: 'error',
      });

      const stopsAtCheck: MigrationOnDisk = {
        ...secondMigration,
        operations: [renameCollection('gone', 'kept')],
      };

      const runs = [
        await run([creates, stopsAtCheck], { unsigned: true }),
        await run([creates, stopsAtCheck], { unsigned: true }),
      ];

      expect(runs.map(outcome)).toEqual(['MIGRATION.PRECHECK_FAILED', 'MIGRATION.PRECHECK_FAILED']);
      expect(await state()).toMatchObject({ signature: null, ledger: [] });
      expect(whyOf(runs[0] ?? expect.fail())).not.toContain('recorded');
    });

    it.each([
      ['an operation stops', FIELDS_AT[SECOND]],
      ['the schema check stops', ['a', 'b', 'lacking']],
    ])(
      'records the migrations found done when an operation of a later one has to run and %s, and then finishes',
      async (_name, fields = []) => {
        const createUsers: MigrationOnDisk = {
          name: '001_users',
          from: EMPTY_CONTRACT_HASH,
          to: FIRST,
          operations: [
            createCollection('users', {
              validator: { $jsonSchema: usersSchema() },
              validationLevel: 'strict',
              validationAction: 'error',
            }),
          ],
        };
        const stopsInSchemaCheck = fields !== FIELDS_AT[SECOND];
        if (stopsInSchemaCheck) await fixNames();

        const stopped = await run([createUsers, second], {
          unsigned: true,
          destinationFields: fields,
        });

        expect({ outcome: outcome(stopped), ...(await state()) }).toMatchObject({
          outcome: stopsInSchemaCheck
            ? 'MIGRATION.SCHEMA_VERIFY_FAILED'
            : 'MIGRATION.EXECUTION_FAILED',
          signature: FIRST,
          ledger: ['001_users'],
        });
        if (!stopsInSchemaCheck) await fixNames();
        const finished = await run([second]);

        expect({ outcome: outcome(finished), ...(await state()) }).toMatchObject({
          outcome: 'ok',
          signature: SECOND,
          ledger: ['001_users', '002_second'],
        });
      },
    );

    it('records the migrations found done with the first one that runs an operation', async () => {
      await db().createCollection('items', {
        validator: { $jsonSchema: { bsonType: 'object' } },
        validationLevel: 'strict',
        validationAction: 'error',
      });
      const runs: MigrationOnDisk = {
        ...secondMigration,
        operations: [countRun('second')],
      };
      const stopsThird: MigrationOnDisk = { ...third, operations: [UNIQUE_NAMES] };

      const stopped = await run([creates, runs, stopsThird], { unsigned: true });

      expect({ outcome: outcome(stopped), ...(await state()) }).toEqual({
        outcome: 'MIGRATION.EXECUTION_FAILED',
        signature: SECOND,
        invariants: [],
        ledger: ['001_items', '002_second'],
        counts: { second: 1 },
      });
    });

    it('records a migration that ran before the next one stopped', async () => {
      const stopped = await run([creates, stops], { unsigned: true });

      expect({ outcome: outcome(stopped), ...(await state()) }).toMatchObject({
        outcome: 'MIGRATION.EXECUTION_FAILED',
        signature: FIRST,
        ledger: ['001_items'],
      });
    });
  });
});
