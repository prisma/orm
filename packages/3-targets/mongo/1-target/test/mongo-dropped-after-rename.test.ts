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
  database: string | undefined = 'shop',
  done: ReadonlySet<number> = new Set(),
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
      databaseOf: async () => database,
    },
    space,
    done,
  );
}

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
    expect((await stopOf([[DROP, ...chain]], ['a', 'b']))?.why).toContain(
      'rename it back in mongosh with db.getCollection("b").renameCollection("c"), then db.getCollection("a").renameCollection("b")',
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

  it('says to look at the collection before anything that lets the run drop it', async () => {
    const whys = [
      (await stopOf([[DROP], [RENAME]], ['a']))?.why,
      (await stopOf([[DROP, RENAME]], ['a']))?.why,
    ];

    for (const why of whys) {
      expect(why).toMatch(
        /Only if you have looked at a and it does not hold the documents that were in b: restore b, or create it empty if it held nothing, and run the command again, which then drops a\.$/,
      );
    }
    expect(whys[1]).toMatch(
      /Look at what a holds\..*rename it back in mongosh .*Only if you have looked/,
    );
  });

  it('says to create the collection empty only when it is known to have held nothing, when both are missing', async () => {
    expect((await stopOf([[DROP], [RENAME]], []))?.why).toMatch(
      /Only if you know that b held nothing, create it empty instead\.$/,
    );
  });

  describe('when the collection to rename exists', () => {
    it.each([
      ['in two migrations', [[DROP], [RENAME]]],
      ['in one migration', [[DROP, RENAME]]],
      ['whose validator changes after it', [[DROP], [RENAME, setValidation('a', {})]]],
    ])('stops when only the one to drop has a validator, %s', async (_name, migrations) => {
      const stop = await stopOn(migrations, { a: MANAGED, b: BARE });

      expect(stop?.message).toContain('which may hold the documents of collection b');
      const lines = (stop?.why ?? '').split('\n');
      expect(lines).toEqual([
        expect.stringMatching(/^Count the documents of both .* one of two causes:$/),
        expect.stringMatching(/^1\. A migration or a script filled b on purpose\. .*as a\.$/),
        expect.stringMatching(
          /^2\. An earlier db migrate renamed the real b .* a holds those that were in b\.$/,
        ),
        expect.stringMatching(
          /^If it is 1, keep b\. .*Otherwise rename a to an unused name .*compare/,
        ),
        expect.stringMatching(/^If it is 2, /),
        expect.stringMatching(/^If you cannot tell, change nothing .*db update would drop it/),
      ]);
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
      expect(stop?.why).not.toContain('neither fits');
    });

    it('says that neither cause fits a collection that is empty', async () => {
      const stop = await stopOn([[DROP], [RENAME]], {
        a: { ...MANAGED, documents: 50 },
        b: { documents: 0 },
      });

      expect(stop?.why).toContain(
        'b is empty, so neither fits. If somebody created it after a stop, drop it and look at what a holds.',
      );
    });

    it('says to move the new collection aside before the rename back in one migration', async () => {
      const stop = await stopOn([[DROP, RENAME]], { a: MANAGED, b: BARE });

      expect(stop?.why).toMatch(
        /first follow .* if db migrate of Prisma 8\.0\.1 stopped on this database\. .*rename b to an unused name, .*; then rename it back in mongosh with db\.getCollection\("a"\)\.renameCollection\("b"\)/,
      );
    });
  });

  it('names the collection made for a write that a pending rename leads to the missing one', async () => {
    const stop = await stopOn([[renameCollection('x', 'b')], [DROP], [RENAME]], {
      a: MANAGED,
      x: BARE,
    });

    expect(stop?.why).toMatch(
      /rename collection b to a, which the pending migrations make from x\. But x has no validator [\s\S]* rename a to an unused name and run the command again/,
    );
    expect(stop?.why).not.toContain('the database has no b');
  });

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

  it('warns of a data transform that runs again when one migration drops and renames', async () => {
    const why = (await stopOf([[DROP, RENAME]], ['a']))?.why;

    expect(why).toContain('also a data transform without a check');
    expect(why).toMatch(
      /give it a check in migration\.ts and run that file with node\. .*from a missing a a \$out empties b: first give it a check that finds the documents of a missing in b, and run migration\.ts with node, .* Then rename it back/,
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
        new Set(),
      ),
    ).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringContaining('Prisma could not read the name of this one'),
    });
  });

  it('lets the run go on when an earlier run finished the drop, or both, and this one skips them', async () => {
    const live = { a: MANAGED };

    expect(await stopOn([[DROP, RENAME]], live, undefined, 'app', 'shop', new Set([0, 1]))).toBe(
      undefined,
    );
    expect(await stopOn([[DROP, RENAME]], live, undefined, 'app', 'shop', new Set([0]))).toBe(
      undefined,
    );
  });

  it('stops when one operation both drops and renames', async () => {
    const both = { ...DROP, execute: [...DROP.execute, ...RENAME.execute] };

    expect(await stopOf([[both]], ['a'])).toMatchObject({ code: 'MIGRATION.PRECHECK_FAILED' });
    expect(await stopOf([[both]], ['a', 'b'])).toBeUndefined();
  });

  it("names no migration.ts for an extension's migration", async () => {
    const stop = await stopOf([[DROP, RENAME]], ['a'], undefined, 'geo');

    expect(stop?.why).toContain(
      'only a new version of the extension can change its operations: stop here until you have a version that adds the check. Then rename it back in mongosh',
    );
    expect(stop?.why).not.toContain('migration.ts');
  });

  it('leaves out a later match that would drop nothing', async () => {
    const other = [dropCollection('x'), renameCollection('y', 'x'), renameCollection('z', 'y')];

    const stop = await stopOf([[DROP], [RENAME], other], ['a', 'y']);

    expect(stop?.meta).toMatchObject({ droppedCollection: 'a' });
  });
});
