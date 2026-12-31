import type {
  AnyMongoMigrationOperation,
  ListIndexesCommand,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  MongoMergeStage,
  MongoOutStage,
  RawFindOneAndUpdateCommand,
  RawInsertOneCommand,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import {
  createCollection,
  createIndex,
  dataTransform,
  dropCollection,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  setValidation,
} from '../src/core/migrations/migration-factories';
import { dropOfRenamedCollection } from '../src/core/migrations/mongo-dropped-after-rename';
import { StubInspectionExecutor } from './mongo-runner-harness';

const DROP = dropCollection('a');
const RENAME = renameCollection('b', 'a');
const rawCopy = (stage: Record<string, unknown>) =>
  dataTransform('copy', { run: () => rawAggregate('old', [stage]) });
const copyInto = (collection: string) => rawCopy({ $merge: { into: collection } });

const structuredCopy = (stage: MongoOutStage | MongoMergeStage) => {
  const plan = rawUpdateMany('old', {}, {});
  return dataTransform('structured copy', {
    run: () => ({ ...plan, command: new AggregateCommand('old', [stage]) }),
  });
};

const upsertInto = (collection: string) =>
  new RawFindOneAndUpdateCommand(collection, { n: 1 }, { $set: { n: 1 } }, true);

const write = (command: RawInsertOneCommand | RawFindOneAndUpdateCommand) =>
  dataTransform('write', {
    run: () => ({ ...rawUpdateMany(command.collection, {}, {}), command }),
  });

/** What stops a run of `migrations`, named "1", "2" and so on, on a database with `collections`. */
async function stopOf(
  migrations: readonly (readonly AnyMongoMigrationOperation[])[],
  collections: readonly string[],
  dirNameOf: (index: number) => string = (index) => `${index + 1}`,
  space = 'app',
) {
  return stopOn(
    migrations,
    Object.fromEntries(collections.map((name) => [name, MANAGED])),
    dirNameOf,
    space,
  );
}

interface Collection {
  readonly type?: string;
  readonly options?: Readonly<Record<string, unknown>>;
  readonly indexes?: readonly string[];
  readonly documents?: number;
}

/** As Prisma makes a collection for a model, and as MongoDB makes one for a write. */
const MANAGED: Collection = { options: { validator: { $jsonSchema: {} } } };
const BARE: Collection = {};

class InspectionOf extends StubInspectionExecutor {
  constructor(private readonly live: Readonly<Record<string, Collection>>) {
    super();
    this.collections = Object.entries(live).map(([name, { type, options }]) => ({
      name,
      type: type ?? 'collection',
      options: options ?? {},
    }));
  }

  override async listIndexes(command: ListIndexesCommand) {
    return ['_id_', ...(this.live[command.collection]?.indexes ?? [])].map((name) => ({ name }));
  }
}

async function stopOn(
  migrations: readonly (readonly AnyMongoMigrationOperation[])[],
  live: Readonly<Record<string, Collection>>,
  dirNameOf: (index: number) => string = (index) => `${index + 1}`,
  space = 'app',
  database: string | null = 'shop',
) {
  const inspection = new InspectionOf(live);
  let end = 0;
  const planned = migrations.map((operations, index) => {
    const start = end;
    end += operations.length;
    const edge = {
      dirName: dirNameOf(index),
      migrationHash: `h${index + 1}`,
      from: `c${index}`,
      to: `c${index + 1}`,
      operationCount: operations.length,
    };
    return { edge, start, end };
  });
  return dropOfRenamedCollection(
    migrations.flat(),
    planned,
    {
      inspection,
      countDocuments: async (collection) => live[collection]?.documents,
      databaseOf: async () => database ?? undefined,
    },
    space,
  );
}

/** The steps of a stop, each as its words. */
const stepsOf = (
  stop: { readonly nextActions?: readonly { readonly label: string }[] } | undefined,
) => (stop?.nextActions ?? []).map(({ label }) => label);

describe('dropOfRenamedCollection', () => {
  it.each([
    ['nothing else touches the collection to rename', []],
    [
      'its documents are updated',
      [dataTransform('fill', { run: () => rawUpdateMany('b', {}, { $set: { n: 1 } }) })],
    ],
    ['its validator is changed', [setValidation('b', { bsonType: 'object' })]],
    ['a copy goes into another collection', [copyInto('other')]],
    ['a $out goes into another collection', [structuredCopy(new MongoOutStage('other'))]],
    [
      'a $merge goes into another collection',
      [structuredCopy(new MongoMergeStage({ into: 'other' }))],
    ],
    [
      'a $merge goes into its name in another database',
      [structuredCopy(new MongoMergeStage({ into: { db: 'archive', coll: 'b' } }))],
    ],
    [
      'a $out goes into its name in another database',
      [structuredCopy(new MongoOutStage('b', 'archive'))],
    ],
    [
      'a raw $merge goes into its name in another database',
      [rawCopy({ $merge: { into: { db: 'archive', coll: 'b' } } })],
    ],
    [
      'a raw $out goes into its name in another database',
      [rawCopy({ $out: { db: 'archive', coll: 'b' } })],
    ],
    ['a rename to its name has no source', [renameCollection('c', 'b')]],
  ])('stops when the collection to rename is missing and %s', async (_name, between) => {
    expect(await stopOf([[DROP], [...between, RENAME]], ['a'])).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { droppingMigration: '1', renamingMigration: '2' },
    });
  });

  it.each([
    ['the collection to rename exists', [[DROP], [RENAME]], ['a', 'b']],
    ['a create makes it', [[DROP], [createCollection('b'), RENAME]], ['a']],
    [
      'an index makes it',
      [[DROP], [createIndex('b', [{ field: 'n', direction: 1 }]), RENAME]],
      ['a'],
    ],
    ['a rename makes it', [[DROP], [renameCollection('c', 'b'), RENAME]], ['a', 'c']],
    ['a copy makes it', [[DROP], [copyInto('b'), RENAME]], ['a']],
    ['a $out makes it', [[DROP], [structuredCopy(new MongoOutStage('b')), RENAME]], ['a']],
    [
      'a $merge makes it',
      [[DROP], [structuredCopy(new MongoMergeStage({ into: 'b' })), RENAME]],
      ['a'],
    ],
    [
      'a $merge that names the database makes it',
      [[DROP], [structuredCopy(new MongoMergeStage({ into: { db: 'shop', coll: 'b' } })), RENAME]],
      ['a'],
    ],
    [
      'a $out that names the database makes it',
      [[DROP], [structuredCopy(new MongoOutStage('b', 'shop')), RENAME]],
      ['a'],
    ],
    [
      'a raw $merge that names the database makes it',
      [[DROP], [rawCopy({ $merge: { into: { db: 'shop', coll: 'b' } } }), RENAME]],
      ['a'],
    ],
    [
      'an insert makes it',
      [[DROP], [write(new RawInsertOneCommand('b', { n: 1 })), RENAME]],
      ['a'],
    ],
    ['an upsert makes it', [[DROP], [write(upsertInto('b')), RENAME]], ['a']],
    [
      'a chain of renames makes it',
      [[DROP], [renameCollection('d', 'c'), renameCollection('c', 'b'), RENAME]],
      ['a', 'd'],
    ],
    [
      'a chain of renames takes the freed names',
      [[DROP], [RENAME, renameCollection('c', 'b')]],
      ['a', 'b', 'c'],
    ],
    [
      'a write makes the dropped name again before the rename',
      [[DROP], [write(new RawInsertOneCommand('a', { n: 1 })), RENAME]],
      ['a'],
    ],
    ['the drop comes after the rename', [[RENAME], [DROP]], ['a']],
    ['nothing drops the new name', [[RENAME]], ['a']],
  ])('lets the run go on when %s', async (_name, migrations, collections) => {
    expect(await stopOf(migrations, collections)).toBeUndefined();
  });

  it('leaves an operation of db update alone, which has no migration', async () => {
    expect(await stopOf([[DROP, RENAME]], ['a'], () => '')).toBeUndefined();
  });

  it('stops when a later rename has taken the freed name, and its source is missing', async () => {
    const chain = [RENAME, renameCollection('c', 'b')];

    expect(await stopOf([[DROP], chain], ['a', 'b'])).toMatchObject({
      message: expect.stringContaining('may hold the documents of collection b'),
      why: expect.stringContaining('the database has no c'),
    });
    expect(stepsOf(await stopOf([[DROP, ...chain]], ['a', 'b'])).join('\n')).toContain(
      'undo the renames in mongosh with db.getCollection("b").renameCollection("c"), then db.getCollection("a").renameCollection("b")',
    );
  });

  it('names the last collection renamed to a name that is dropped twice', async () => {
    const stop = await stopOf(
      [
        [DROP, RENAME],
        [DROP, renameCollection('d', 'a')],
      ],
      ['a'],
    );

    expect(stop?.meta).toMatchObject({ renamedCollection: 'd', droppingMigration: '2' });
  });

  const OTHER_SOURCE = ['open-url', ...Array.from({ length: 5 }, () => 'user-choice')];

  it.each([
    [
      'two migrations',
      [[DROP], [RENAME]],
      ['user-choice', 'open-url', 'open-url', ...OTHER_SOURCE],
    ],
    [
      'one migration',
      [[DROP, RENAME]],
      [
        'user-choice',
        'open-url',
        'edit-file',
        'run-command',
        'user-choice',
        'open-url',
        'user-choice',
        'user-choice',
        'user-choice',
        'open-url',
        ...OTHER_SOURCE,
      ],
    ],
  ])(
    'says what is at stake, and to look at the collection first and restore the other one last, for %s',
    async (_name, migrations, kinds) => {
      const stop = await stopOf(migrations, ['a']);
      const steps = stepsOf(stop);

      expect(stop?.why).toMatch(
        /: an earlier db migrate that stopped may have renamed it already, and then a holds the only copy of the documents that were in b\.$/,
      );
      expect(stop?.nextActions?.map(({ kind }) => kind)).toEqual(kinds);
      expect(steps[0]).toMatch(
        /^Look at what a holds, and find out whether it holds the documents that were in b\. Until db migrate has finished, run neither db sign, except as the upgrade instructions say, because it compares only the schema and can record data changes that never ran, nor db update, which can drop a$/,
      );
      expect(steps[1]).toMatch(/^If a holds .* follow "mongo-recorded-migrations"/);
      const may =
        'Only if a does not hold the documents that were in b, no pending migration reads or changes a before the drop, and the upgrade instructions are done if db migrate of Prisma 8.0.1 ever stopped on this database';
      expect(steps.slice(-6)).toEqual([
        'Only if a does not hold the documents that were in b, and a pending migration reads or changes a before the drop, don\'t rename a, and follow "A MongoDB collection whose documents a drop would delete"',
        `${may}: stop the application's writes to a and b, and keep them stopped until the run has finished and what you need of a is copied back`,
        `${may}, and only once the writes are stopped: rename a to an unused name. Don't run db update while somebody still needs the renamed collection, because it drops that one`,
        `${may}, and only once a has an unused name and the writes are still stopped: restore b, or create it empty if it held nothing. If it exists again, because the application has written to it, keep it, and restore the others into it. In each case, give it the validator and the indexes that it had, which stand in the ops.json of the finished migrations: without them, the run fails at its end`,
        `${may}, and only once b is there again and the writes are still stopped: see that a does not exist, and run the command again, which then drops nothing. If a exists again, the application has written to it: first rename it, too, to another unused name, and copy what you need of it into the new a after the run`,
        `${may}, and only once that run has finished: copy the documents that you still need from the collection set aside into the new a, or the name that a later migration of that run gave it, before the application writes again. First make the changes in them that the migrations of that run made to documents, because no run makes them again`,
      ]);
      const goOn = steps.filter((step) => step.includes('run the command again'));
      expect(goOn).toHaveLength(migrations.length === 2 ? 1 : 2);
      for (const step of goOn) {
        expect(step).toMatch(
          /^Only if a (holds|does not hold) the documents that were in b, (no pending migration reads or changes a before the drop, and )?the upgrade instructions are done if db migrate of Prisma 8\.0\.1 ever stopped on this database, /,
        );
      }
      expect(JSON.stringify(stop?.nextActions)).not.toContain('{bin} db');
    },
  );

  it.each<[string, Readonly<Record<string, Collection>>]>([
    ['created empty', { aside: MANAGED, b: { documents: 0 } }],
    ['restored with its validator', { aside: MANAGED, b: MANAGED }],
    ['made by a write that came too late', { aside: MANAGED, b: { documents: 1 } }],
  ])('lets the run go on once a has an unused name and b is %s', async (_name, live) => {
    for (const migrations of [[[DROP], [RENAME]], [[DROP, RENAME]]]) {
      expect(await stopOn(migrations, live)).toBeUndefined();
    }
  });

  it('looks for a backup first when both are missing, and creates the collection empty only when it is known to have held nothing', async () => {
    const steps = stepsOf(await stopOf([[DROP], [RENAME]], []));

    expect(steps[0]).toMatch(
      /^Look for b in a backup .* that stopped\. Until db migrate has finished, run neither db sign, except as the upgrade instructions say, because it compares only the schema and can record data changes that never ran, nor db update$/,
    );
    expect(steps.at(-1)).toMatch(/^If no db migrate has stopped on this database, restore b, /);
    expect(steps.at(-1)).toMatch(/Only if you know that b held nothing, create it empty instead$/);
  });

  describe('when the collection to rename exists', () => {
    it.each([
      ['in two migrations', [[DROP], [RENAME]]],
      ['in one migration', [[DROP, RENAME]]],
      ['whose validator changes after it', [[DROP], [RENAME, setValidation('a', {})]]],
    ])('stops when only the one to drop has a validator, %s', async (_name, migrations) => {
      const stop = await stopOn(migrations, { a: MANAGED, b: BARE });

      expect(stop?.message).toContain('which may hold the documents of collection b');
      expect(stop?.why).toMatch(
        /^Prisma could not count the documents of both collections\. Migration "\d" is still to rename collection b to a, but b looks as if MongoDB made it for a write: it has no validator and no index, while a has a validator\.$/,
      );
      const steps = stepsOf(stop);
      expect(steps[0]).toMatch(
        /^Find out which of the two it is\. Either a migration or a script filled b on purpose, and then it holds about as many documents as the collection it was copied from\. Or an earlier db migrate renamed the real b and then stopped, and MongoDB made b again for a write; then b holds only a few documents, all recent, and a holds the only copy of those that were in b\. Count the documents in mongosh, .*\. If you cannot tell which it is, change nothing\. Until db migrate has finished, run neither db sign, except as the upgrade instructions say, because it compares only the schema and can record data changes that never ran, nor db update, which can drop a$/,
      );
      expect(steps[1]).toMatch(
        /^Only if b was filled on purpose, and db migrate of Prisma 8\.0\.1 ever stopped .* first follow "mongo-recorded-migrations"/,
      );
      expect(steps[2]).toMatch(
        /^Only if b was filled on purpose, and a pending migration reads or changes a before the drop, don't rename a, /,
      );
      expect(steps[3]).toMatch(
        /^Only if b was filled on purpose, no pending migration reads .*: stop the application's writes to a and .*, and keep them stopped until the run has finished and what only a held is copied back\. Then compare b .* is unclear, stop here\. Note, too, which documents that you need only a holds, also ones written after a stop$/,
      );
      expect(steps[4]).toMatch(
        /^Only if b was filled on purpose, no pending migration reads .*, and only once the writes are stopped and b is up to date: rename a to an unused name\. Don't run db update while /,
      );
      expect(steps[5]).toMatch(
        /^Only if b was filled on purpose, no pending migration reads .*, and only once a has an unused name and the writes are still stopped: see that a does not exist, and run the command again, which then drops nothing\. If a exists again, the application has written to it: first rename it, too, to another unused name, and copy what you need of it into the new a after the run$/,
      );
      expect(steps[6]).toMatch(
        /^Only if b was filled on purpose, .*, and only once that run has finished: copy the documents that you need and that only a held from the collection set aside into the new a, or the name that a later migration of that run gave it, before the application writes again\. First make the changes in them /,
      );
      expect(steps[7]).toBe(
        'If neither fits, because a does not hold the documents that were in b, and b holds only what the application has written since b was gone, follow "A MongoDB collection whose documents a drop would delete", which keeps both',
      );
      expect(steps[8]).toMatch(
        /^If an earlier run renamed the real b.* follow "mongo-recorded-migrations"/,
      );
    });

    it.each<[string, Readonly<Record<string, Collection>>]>([
      ['has a validator', { a: MANAGED, b: MANAGED }],
      ['has an index', { a: MANAGED, b: { indexes: ['n_1'] } }],
      ['is capped', { a: MANAGED, b: { options: { capped: true, size: 4096 } } }],
      ['is a time series', { a: MANAGED, b: { type: 'timeseries' } }],
      ['has no validator, like the one to drop', { a: { indexes: ['n_1'] }, b: BARE }],
      ['is all there is, as after the one to drop was renamed', { aside: MANAGED, b: BARE }],
    ])('lets the run go on when it %s', async (_name, live) => {
      expect(await stopOn([[DROP], [RENAME]], live)).toBeUndefined();
    });

    it('opens with the number of documents of each', async () => {
      const stop = await stopOn([[DROP], [RENAME]], {
        a: { ...MANAGED, documents: 50 },
        b: { documents: 1 },
      });

      expect(stop?.why).toMatch(/^a holds 50 documents, and b holds 1 document\. /);
    });

    it('says that neither cause fits a collection that is empty', async () => {
      const stop = await stopOn([[DROP], [RENAME]], {
        a: { ...MANAGED, documents: 50 },
        b: { documents: 0 },
      });

      expect(stepsOf(stop).slice(1, 3)).toEqual([
        "b was empty when Prisma counted, so neither fits. Stop the application's writes to b and a, and keep them stopped until the run has finished, and count the documents in b again. If it holds some now, find out which of the two it is",
        "Only once the writes are stopped and b is still empty: rename b to an unused name, and don't drop it, so that nothing can be lost. Then look at what a holds, and run the command again, which then says what to do about a",
      ]);
      expect(stepsOf(stop).join('\n')).not.toMatch(/drop it, and/);
    });

    it('says to move the new collection aside before the rename back in one migration', async () => {
      const stop = await stopOn([[DROP, RENAME]], { a: MANAGED, b: BARE });

      const may =
        'Only if an earlier run renamed the real b, the upgrade instructions are done if db migrate of Prisma 8.0.1 ever stopped on this database, and no data transform of this migration still needs a check or a filter';
      expect(stepsOf(stop).slice(-5)).toEqual([
        `${may}: stop the application's writes to a and b, and keep them stopped until the run has finished and the documents are copied back`,
        `${may}, and only once the writes are stopped: rename b to an unused name. Don't run db update while somebody still needs the renamed collection, because it drops that one`,
        `${may}, and only once the writes are stopped and b has an unused name: undo the rename in mongosh with db.getCollection("a").renameCollection("b"). Don't run db update before the run has finished, because it can drop a collection under its old name`,
        `${may}, and only once the rename is undone and the writes are still stopped: see that a does not exist, and run the command again, which then drops nothing. If a exists again, the application has written to it: first rename it, too, to another unused name, and copy what you need of it into the new a after the run`,
        `${may}, and only once that run has finished: copy the documents that you need from the collection that was b into a, or the name that a later migration of that run gave it, before the application writes again. First make the changes in them that this migration and the later ones of that run made to documents, because no run makes them again`,
      ]);
    });

    it('copies the documents set aside into the name that the last rename of a chain gives', async () => {
      const stop = await stopOn([[DROP, RENAME, renameCollection('c', 'b')]], {
        a: MANAGED,
        b: MANAGED,
        c: BARE,
      });

      expect(stepsOf(stop).at(-1)).toMatch(
        /copy the documents that you need from the collection that was c into b, or the name that a later migration of that run gave it, before the application writes again\. First make the changes in them that this migration and the later ones of that run made to documents, /,
      );
    });
  });

  it('names the collection made for a write that a pending rename leads to the missing one', async () => {
    const stop = await stopOn([[renameCollection('x', 'b')], [DROP], [RENAME]], {
      a: MANAGED,
      x: BARE,
    });

    expect(stop?.why).toMatch(
      /rename collection b to a, which the pending migrations make from x, but x looks as if MongoDB made it for a write: it has no validator /,
    );
    expect(stepsOf(stop)[1]).toMatch(
      /^Only if x was filled on purpose, and db migrate of Prisma 8\.0\.1 ever stopped/,
    );
    expect(stop?.why).not.toContain('the database has no b');
  });

  it.each<[string, readonly (readonly AnyMongoMigrationOperation[])[], string, readonly string[]]>([
    ['the only one', [[DROP], [RENAME]], 'b', []],
    ['one before it', [[renameCollection('x', 'b')], [DROP], [RENAME]], 'x', []],
    ['one after it', [[DROP], [RENAME], [renameCollection('c', 'b')]], 'c', ['b']],
  ])(
    'compares a collection filled on purpose with the one it was copied from, when its rename is %s',
    async (_name, migrations, made, managed) => {
      const stop = await stopOn(migrations, {
        a: MANAGED,
        ...Object.fromEntries(managed.map((name) => [name, MANAGED])),
        [made]: BARE,
      });

      expect(stepsOf(stop)[0]).toContain(
        `filled ${made} on purpose, and then it holds about as many documents as the collection it was copied from.`,
      );
      const step = stepsOf(stop)[3];
      expect(step).toContain(`Only if ${made} was filled on purpose, `);
      expect(step).toContain(
        `stop the application's writes to a and the collection that ${made} was copied from, `,
      );
      expect(step).toContain(
        `Then compare ${made} with the collection it was copied from, which is often a, and bring into ${made} what changed there after the copy, `,
      );
      expect(step).toContain(
        "If you don't know which collection that is, or a difference is unclear, stop here. ",
      );
    },
  );

  it('answers at once for many renames back and forth', async () => {
    const backAndForth = Array.from({ length: 40 }, () => [
      renameCollection('a', 'b'),
      renameCollection('b', 'a'),
    ]).flat();

    const stop = await stopOf(
      [[dropCollection('z'), ...backAndForth, renameCollection('a', 'z')]],
      ['z'],
    );

    expect(stop?.meta).toMatchObject({ droppedCollection: 'z', renamedCollection: 'a' });
  });

  it('asks for a check of a data transform that runs again only where no database has finished the migration', async () => {
    const steps = stepsOf(await stopOf([[DROP, RENAME]], ['a']));

    expect(steps[2]).toMatch(
      /runs again from its first op\. .*from a missing a it empties b\. If no database has finished the migration, add these in its migration\.ts$/,
    );
    expect(steps[3]).toMatch(
      /^After you added the checks and filters in migration\.ts, run the file/,
    );
    expect(steps[4]).toMatch(
      /^If a database has finished the migration, .* go around the migration$/,
    );
  });

  it('takes a database a copy names for another one when its own name cannot be read', async () => {
    const copy = rawCopy({ $merge: { into: { db: 'shop', coll: 'b' } } });
    const live = { a: MANAGED };

    expect(
      await dropOfRenamedCollection(
        [DROP, copy, RENAME],
        [
          {
            edge: { dirName: '1', migrationHash: 'h1', from: 'c0', to: 'c1', operationCount: 3 },
            start: 0,
            end: 3,
          },
        ],
        {
          inspection: new InspectionOf(live),
          countDocuments: async () => undefined,
          databaseOf: async () => undefined,
        },
        'app',
      ),
    ).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringContaining('Prisma could not read the name of this one'),
    });
  });

  describe.each([
    ['of the application', 'app'],
    ['of an extension', 'geo'],
  ])(
    'gives a condition on the documents in every step that runs the command again,',
    (_of, space) => {
      const copyInOwnDatabase = rawCopy({ $merge: { into: { db: 'shop', coll: 'b' } } });
      const inTwo = [[DROP], [RENAME]];
      const inOne = [[DROP, RENAME]];
      const withCopy = [[DROP], [copyInOwnDatabase, RENAME]];
      const CONDITION =
        /^(Only if|If) .*(holds? the documents that were in|filled on purpose|renamed the real|no db migrate has stopped)/;

      it.each<
        [
          string,
          readonly (readonly AnyMongoMigrationOperation[])[],
          Readonly<Record<string, Collection>>,
          boolean,
        ]
      >([
        ['one is missing, in two migrations', inTwo, { a: MANAGED }, true],
        ['one is missing, in one migration', inOne, { a: MANAGED }, true],
        ['one is missing, and the database is unknown', withCopy, { a: MANAGED }, false],
        ['both are missing', inTwo, { other: MANAGED }, true],
        ['both are missing, and the database is unknown', withCopy, { other: MANAGED }, false],
        ['one looks made for a write, in two migrations', inTwo, { a: MANAGED, b: BARE }, true],
        ['one looks made for a write, in one migration', inOne, { a: MANAGED, b: BARE }, true],
        [
          'one looks made for a write, and the database is unknown',
          withCopy,
          { a: MANAGED, b: BARE },
          false,
        ],
      ])(`${_of}, when %s`, async (_name, migrations, live, known) => {
        const stop = await stopOn(migrations, live, undefined, space, known ? 'shop' : null);
        const again = stepsOf(stop).filter((step) =>
          /run the command again|run the file/.test(step),
        );

        expect(again.length).toBeGreaterThan(0);
        expect(stop?.why?.includes('could not read the name of this one')).toBe(!known);
        expect(stop?.why).not.toMatch(/\n|db sign|db update|run the command again/);
        expect(stepsOf(stop)[0]).toContain(
          '. Until db migrate has finished, run neither db sign, except as the upgrade instructions say, because it compares only the schema and can record data changes that never ran, nor db update',
        );
        for (const step of stepsOf(stop).filter((text) => /renameCollection|: rename/.test(text))) {
          expect(step).toMatch(/Don't run db update (while|before)/);
          expect(step).toContain('only once the writes are stopped');
        }
        if (!known && Object.hasOwn(live, 'a') && !Object.hasOwn(live, 'b')) {
          for (const step of stepsOf(stop).filter((text) =>
            /copy that names|changed copy|out of the copy/.test(text),
          )) {
            expect(step).toContain(
              "the application's writes to a are stopped, what you still need of a is backed up, ",
            );
          }
        }
        for (const step of again.filter((text) => !text.startsWith('After you added the checks'))) {
          expect(step).toMatch(CONDITION);
          expect(step).toMatch(
            /no( other)? db migrate|if db migrate of Prisma 8\.0\.1 ever stopped/,
          );
        }
      });
    },
  );

  it('stops when one operation both drops and renames', async () => {
    const both = { ...DROP, execute: [...DROP.execute, ...RENAME.execute] };

    expect(await stopOf([[both]], ['a'])).toMatchObject({ code: 'MIGRATION.PRECHECK_FAILED' });
    expect(await stopOf([[both]], ['a', 'b'])).toBeUndefined();
  });

  it("names no migration.ts for an extension's migration", async () => {
    const stop = await stopOf([[DROP, RENAME]], ['a'], undefined, 'geo');

    const steps = stepsOf(stop).join('\n');
    expect(steps).toContain(
      'only a new version of the extension can change its operations: stop here until you have a version that adds these\nOnly if a holds the documents that were in b, the upgrade instructions are done',
    );
    expect(`${stop?.why}${steps}`).not.toContain('migration.ts');
  });

  it('leaves out a later match that would drop nothing', async () => {
    const other = [dropCollection('x'), renameCollection('y', 'x'), renameCollection('z', 'y')];

    const stop = await stopOf([[DROP], [RENAME], other], ['a', 'y']);

    expect(stop?.meta).toMatchObject({ droppedCollection: 'a' });
  });
});
