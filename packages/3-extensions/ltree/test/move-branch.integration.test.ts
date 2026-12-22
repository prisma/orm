/**
 * The README's recipe for moving a branch: one `UPDATE` puts the new parent in front of what is left of each path from the moved label on.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ltree from '../src/exports/runtime';
import { contract } from './fixtures/readme-contract';
import { controlClient } from './helpers/control';

const paths = [
  'Top',
  'Top.Hobbies',
  'Top.Science',
  'Top.Science.Astronomy',
  'Top.Science.Astronomy.Cosmology',
  'Top.ScienceFiction',
];

describe('moving a branch', { concurrent: false, timeout: timeouts.spinUpPpgDev }, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeEach(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    db = postgres({ contract, url: database.connectionString, extensions: [ltree] });
    await db.orm.public.Category.createAndCount(
      paths.map((path, index) => ({ id: index + 1, name: path, path })),
    );
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function moveBranch(branch: string, newParent: string) {
    if (newParent === branch || newParent.startsWith(`${branch}.`)) {
      throw new Error(`${branch} cannot move under itself`);
    }
    const labelsAbove = branch.split('.').length - 1;
    await db.orm.public.Category.where((c) => c.path.isDescendantOf(branch)).updateAll(
      (c, { fns }) => ({
        path: fns.raw`${newParent}::ltree || ${fns.subpath(c.path, labelsAbove)}`.returns(
          'pg/ltree@1',
        ),
      }),
    );
  }

  const byId = async () =>
    (
      await db.orm.public.Category.select('path')
        .orderBy((c) => c.id.asc())
        .all()
    ).map((row) => row.path);

  it('moves the node, with its own label, and everything below it, and nothing else', async () => {
    await moveBranch('Top.Science', 'Top.Hobbies');

    expect(await byId()).toEqual([
      'Top',
      'Top.Hobbies',
      'Top.Hobbies.Science',
      'Top.Hobbies.Science.Astronomy',
      'Top.Hobbies.Science.Astronomy.Cosmology',
      'Top.ScienceFiction',
    ]);
  });

  it('moves the root row and the whole tree under a new root', async () => {
    await moveBranch('Top', 'World');

    expect(await byId()).toEqual(paths.map((path) => `World.${path}`));
  });

  it('refuses a move under itself, and allows one under a sibling whose name starts the same', async () => {
    await expect(moveBranch('Top.Science', 'Top.Science')).rejects.toThrow('under itself');
    await expect(moveBranch('Top.Science', 'Top.Science.Astronomy')).rejects.toThrow(
      'under itself',
    );
    expect(await byId()).toEqual(paths);

    await moveBranch('Top.Science', 'Top.ScienceFiction');
    expect((await byId()).slice(2, 4)).toEqual([
      'Top.ScienceFiction.Science',
      'Top.ScienceFiction.Science.Astronomy',
    ]);
  });
});
