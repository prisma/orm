import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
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
const copyInto = (collection: string) =>
  dataTransform('copy', {
    run: () => rawAggregate('old', [{ $merge: { into: collection } }]),
  });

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
) {
  const inspection = new StubInspectionExecutor();
  inspection.collections = collections.map((name) => ({ name }));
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
  return dropOfRenamedCollection(migrations.flat(), planned, inspection);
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
    expect(whys[1]).toMatch(/look at a\..*rename it back in mongosh .*Only if you have looked/);
  });

  it('says to create the collection empty only when it is known to have held nothing, when both are missing', async () => {
    expect((await stopOf([[DROP], [RENAME]], []))?.why).toMatch(
      /Only if you know that b held nothing, create it empty instead\.$/,
    );
  });
});
