import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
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

/** What stops a run of `migrations`, named "1", "2" and so on, on a database with `collections`. */
async function stopOf(
  migrations: readonly (readonly AnyMongoMigrationOperation[])[],
  collections: readonly string[],
) {
  const inspection = new StubInspectionExecutor();
  inspection.collections = collections.map((name) => ({ name }));
  let end = 0;
  const planned = migrations.map((operations, index) => {
    const start = end;
    end += operations.length;
    const edge = {
      dirName: `${index + 1}`,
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
    ['the drop comes after the rename', [[RENAME], [DROP]], ['a']],
    ['nothing drops the new name', [[RENAME]], ['a']],
  ])('lets the run go on when %s', async (_name, migrations, collections) => {
    expect(await stopOf(migrations, collections)).toBeUndefined();
  });

  it('says to rename the collection back when one migration drops and renames', async () => {
    const stop = await stopOf([[DROP, RENAME]], ['a']);

    expect(stop?.why).toContain('rename it back with db.getCollection("a").renameCollection("b")');
  });
});
