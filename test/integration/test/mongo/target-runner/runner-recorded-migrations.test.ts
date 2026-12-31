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

  it('records the finished ones when the next stops at an index with another collation than its collection gives', async () => {
    await sign(START);
    await db().createCollection('people', { collation: { locale: 'en', strength: 2 } });
    const people = db().collection('people');
    await people.createIndex({ city: 1 }, { name: 'city_1' });
    await people.createIndex({ email: 1 }, { name: 'email_1', collation: { locale: 'simple' } });
    const foundBuilt: MigrationOnDisk = {
      ...second,
      operations: [countRun('second'), createIndex('people', [{ field: 'city', direction: 1 }])],
    };
    const stopping: MigrationOnDisk = {
      ...third,
      operations: [
        ...third.operations,
        createIndex('people', [{ field: 'email', direction: 1 }], { name: 'email_1' }),
      ],
    };

    const stopped = await run([first, foundBuilt, stopping]);

    expect({ outcome: outcome(stopped), ...(await state()) }).toEqual({
      outcome: 'MIGRATION.PRECHECK_FAILED',
      signature: SECOND,
      invariants: ['counted-first'],
      ledger: ['001_first', '002_second'],
      counts: { first: 1, second: 1, third: 1 },
    });
    expect(whyOf(stopped)).toContain('so the next run starts at migration "003_third"');

    await people.dropIndex('email_1');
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

  it('says what is recorded, where the next run starts and which validators changed, and on the next run what it skipped', async () => {
    await sign(START);

    const stopped = await run([first, second]);
    const again = await run([second]);

    expect(whyOf(stopped)).toContain(
      'Migration "001_first" is recorded, so the next run starts at migration "002_second". MongoDB now refuses writes to collection users that do not fit the new validator, also from a version of the application that still runs.',
    );
    expect(whyOf(again)).toContain(
      'The database is recorded at contract first, so the next run starts at migration "002_second" again. This run skipped 2 of the 4 ops of migration "002_second", whose result the database already held.',
    );
  });

  describe('when the process dies', () => {
    const dies = () => Promise.reject(new MongoNetworkError('the connection dropped'));

    it.each([
      ['before the ledger entry', { writeLedgerEntries: dies }],
      ['between the ledger entry and the signature', { updateSignature: dies }],
    ])('%s, the next run finishes with one entry for each migration', async (_name, override) => {
      await sign(START);
      await fixNames();

      await run([first, second], { override: () => override });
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

      await run([first, second], {
        override: ({ updateSignature }) => ({
          updateSignature: (...args) => {
            writes += 1;
            return writes === 1 ? updateSignature(...args) : dies();
          },
        }),
      });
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
    it.each([
      ['a database without a signature', true],
      ['a signed database', false],
    ])(
      'stops before its first operation when it was planned for %s that has moved since',
      async (_name, unsigned) => {
        await sign(FIRST);

        const late = await run([first, second], { unsigned });

        expect({ outcome: outcome(late), completed: late.completed, ...(await state()) }).toEqual({
          outcome: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
          completed: [],
          signature: FIRST,
          invariants: [],
          ledger: [],
          counts: {},
        });
        expect(whyOf(late)).toContain(
          'so it stopped before the first op of this contract space: another command may have run migrations since.',
        );
        expect(late.result.ok ? [] : late.result.failure.nextActions).toEqual([
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /If the other command stopped with an error, first do what its error says\. Then run the command again, which plans from where the database is now$/,
            ),
          },
        ]);
      },
    );

    describe('that applied a migration which starts and ends at one contract', () => {
      const countOnly: MigrationOnDisk = {
        name: '000_count',
        from: START,
        to: START,
        operations: [countRun('only', 'counted-only'), countRun('later')],
      };

      it('stops before its first operation when the other run has recorded it', async () => {
        await sign(START);
        expect(outcome(await run([countOnly], { destinationFields: [] }))).toBe('ok');

        const late = await run([countOnly], { destinationFields: [] });

        expect({ outcome: outcome(late), completed: late.completed, ...(await state()) }).toEqual({
          outcome: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
          completed: [],
          signature: START,
          invariants: ['counted-only'],
          ledger: ['000_count'],
          counts: { only: 1, later: 1 },
        });
      });

      it('stops at its next operation when the other run records it meanwhile', async () => {
        await sign(START);
        let reads = 0;

        const loser = await run([countOnly], {
          destinationFields: [],
          override: ({ readSignature }) => ({
            readSignature: async (space) => {
              reads += 1;
              if (reads === 3) {
                await adapter.updateSignature(
                  driver,
                  APP_SPACE_ID,
                  { storageHash: START },
                  { storageHash: START, profileHash: 'p1', invariants: ['counted-only'] },
                );
              }
              return readSignature(space);
            },
          }),
        });

        expect({ outcome: outcome(loser), counts: (await state()).counts }).toEqual({
          outcome: 'MIGRATION.CONCURRENT_CHANGE',
          counts: { only: 1 },
        });
        expect(whyOf(loser)).toContain(
          'Another command recorded migrations that lead back to contract start in the contract signature of space "app"',
        );
      });
    });

    describe('that applied a part of its route which leaves the storage hash as it was', () => {
      const step = (name: string, from: string, to: string): MigrationOnDisk => ({
        name,
        from,
        to,
        operations: [countRun(name, `counted-${name}`)],
      });
      const away = step('away', START, FIRST);
      const back = step('back', FIRST, START);
      const one = step('one', START, START);
      const two = step('two', START, START);

      it.each([
        ['the whole route, which comes back to its start', [away, back], [away, back]],
        [
          'the route up to there, and it goes on after it',
          [away, back],
          [away, back, step('on', START, SECOND)],
        ],
        ['only the second of two migrations that start and end at one contract', [two], [one, two]],
      ])('stops before its first operation when that is %s', async (_name, other, route) => {
        await sign(START);
        expect(outcome(await run(other, { destinationFields: [] }))).toBe('ok');

        const late = await run(route, { destinationFields: [] });

        const names = other.map(({ name }) => name);
        expect(late.result.ok ? '' : late.result.failure.message).toMatch(
          names.length === 1
            ? /already records what "two" in this run provides \(counted-two\)\.$/
            : /already records what "away" and "back" in this run provide \(counted-away, counted-back\)\.$/,
        );
        expect({ outcome: outcome(late), completed: late.completed, ...(await state()) }).toEqual({
          outcome: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
          completed: [],
          signature: START,
          invariants: names.map((name) => `counted-${name}`),
          ledger: names,
          counts: Object.fromEntries(names.map((name) => [name, 1])),
        });
      });
    });

    it('says that a transform may have run twice when the other run records the same migration during it', async () => {
      await sign(START);
      let reads = 0;

      const loser = await run(
        [
          {
            name: '000_count',
            from: START,
            to: START,
            operations: [countRun('only', 'counted-only')],
          },
        ],
        {
          destinationFields: [],
          override: ({ readSignature }) => ({
            readSignature: async (space) => {
              reads += 1;
              if (reads === 3) {
                await adapter.updateSignature(
                  driver,
                  APP_SPACE_ID,
                  { storageHash: START },
                  { storageHash: START, profileHash: 'p1', invariants: ['counted-only'] },
                );
              }
              return readSignature(space);
            },
          }),
        },
      );

      expect({ outcome: outcome(loser), completed: loser.completed.length }).toEqual({
        outcome: 'MIGRATION.CONCURRENT_CHANGE',
        completed: 1,
      });
      expect(whyOf(loser)).toContain(
        'A data transform that is not safe to run twice may have run twice',
      );
    });

    it('says that its operations changed nothing when it had only recorded a migration found done', async () => {
      await sign(START);
      await db().command({
        collMod: 'users',
        validator: { $jsonSchema: usersSchema('a') },
        validationLevel: 'strict',
        validationAction: 'error',
      });
      const foundDone = { ...first, operations: first.operations.slice(0, 1) };

      const loser = await run([foundDone, second], {
        override: ({ updateSignature }) => ({
          updateSignature: async (...args) => {
            const updated = await updateSignature(...args);
            await moveSignature(FIRST, THIRD);
            return updated;
          },
        }),
      });

      expect({ outcome: outcome(loser), completed: loser.completed.length }).toEqual({
        outcome: 'MIGRATION.CONCURRENT_CHANGE',
        completed: 1,
      });
      expect(whyOf(loser)).toContain("None of this run's ops had changed anything.");
    });

    it('stops at its next operation when its signature is moved under it, and names what db verify shows and what only the data shows', async () => {
      await sign(START);
      let reads = 0;

      const loser = await run([first, second], {
        override: ({ readSignature }) => ({
          readSignature: async (space) => {
            reads += 1;
            if (reads === 3) await moveSignature(START, SECOND);
            return readSignature(space);
          },
        }),
      });

      expect({ outcome: outcome(loser), completed: loser.completed, ...(await state()) }).toEqual({
        outcome: 'MIGRATION.CONCURRENT_CHANGE',
        completed: [first.operations[0]?.id],
        signature: SECOND,
        invariants: [],
        ledger: [],
        counts: {},
      });
      expect(whyOf(loser)).toBe(
        `Another command moved the contract signature of space "app" from start to second while this run was running migrations. Both ran ops at the same time, so this run may have undone part of the other's work, which db verify shows once the other command has ended. A data transform that is not safe to run twice may have run twice, with or without a check, which only the data shows. The operations that ran before the failure stay applied.`,
      );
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
      expect(whyOf(loser)).toContain("may have undone part of the other's work");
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
        'Migration "001_first" is recorded, so the next run starts at migration "002_second".',
      );
    });
  });

  it('is finished by the upgrade instructions after 8.0.1 stopped in the second migration of a signed database', async () => {
    await sign(START);
    await run([first, second]);
    const signatures = db().collection<{ _id: string; storageHash: string }>('prisma_signatures');
    await signatures.updateOne(
      { _id: APP_SPACE_ID },
      { $set: { storageHash: START, invariants: [] } },
    );
    await db().collection('prisma_ledger').deleteMany({});
    await fixNames();
    const again = await run([first, second]);
    expect(outcome(again)).toBe('MIGRATION.PRECHECK_FAILED');
    expect(whyOf(again)).toMatch(
      /^If db migrate of Prisma 8\.0\.1 stopped on this database, migrations that finished are not recorded/,
    );

    const corrected = await signatures.updateOne({ _id: APP_SPACE_ID, storageHash: START }, {
      $set: { storageHash: FIRST, profileHash: 'p1', updatedAt: new Date() },
      $addToSet: { invariants: { $each: ['counted-first'] } },
    } as Parameters<typeof signatures.updateOne>[1]);
    const finished = await run([second]);

    expect({
      matched: corrected.matchedCount,
      outcome: outcome(finished),
      ...(await state()),
    }).toEqual({
      matched: 1,
      outcome: 'ok',
      signature: SECOND,
      invariants: ['counted-first'],
      ledger: ['002_second'],
      counts: { first: 1, second: 2 },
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

    it('writes none, on the first run and the second, while every operation of the finished migrations was found done', async () => {
      await db().createCollection('items', {
        validator: { $jsonSchema: { bsonType: 'object' } },
        validationLevel: 'strict',
        validationAction: 'error',
      });

      const runs = [
        await run([creates, stops], { unsigned: true }),
        await run([creates, stops], { unsigned: true }),
      ];

      expect(runs.map(outcome)).toEqual([
        'MIGRATION.EXECUTION_FAILED',
        'MIGRATION.EXECUTION_FAILED',
      ]);
      expect(await state()).toMatchObject({ signature: null, ledger: [] });
      expect(whyOf(runs[0] ?? expect.fail())).not.toMatch(/(is|are) recorded/);
    });

    it.each([
      ['an operation stops', FIELDS_AT[SECOND]],
      ['the schema check stops', ['a', 'b', 'lacking']],
    ])(
      'records the migrations found done when a later one changed the database and %s, and then finishes',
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
        expect(whyOf(stopped)).toContain(
          'The database has a contract signature now. db sign compares only the schema, so it can record data changes that have not run.',
        );

        if (!stopsInSchemaCheck) await fixNames();
        const finished = await run([second]);

        expect({ outcome: outcome(finished), ...(await state()) }).toMatchObject({
          outcome: 'ok',
          signature: SECOND,
          ledger: ['001_users', '002_second'],
        });
      },
    );

    it('is finished by the upgrade instructions after 8.0.1 stopped in the second migration', async () => {
      const [validator, fill] = second.operations;
      if (validator === undefined || fill === undefined) throw new Error('no operations');
      await fixNames();
      const signatures = db().collection<{ _id: string }>('prisma_signatures');
      await run([first, { ...second, operations: [validator, fill] }], { unsigned: true });
      await signatures.deleteOne({ _id: APP_SPACE_ID });
      await db().collection('prisma_ledger').deleteMany({});
      expect(outcome(await run([first, second], { unsigned: true }))).toBe(
        'MIGRATION.PRECHECK_FAILED',
      );

      await signatures.insertOne({
        _id: APP_SPACE_ID,
        storageHash: FIRST,
        profileHash: 'p1',
        invariants: ['counted-first'],
        updatedAt: new Date(),
      } as { _id: string });
      const finished = await run([second]);

      expect({ outcome: outcome(finished), ...(await state()) }).toEqual({
        outcome: 'ok',
        signature: SECOND,
        invariants: ['counted-first'],
        ledger: ['002_second'],
        counts: { first: 1, second: 1 },
      });
    });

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
