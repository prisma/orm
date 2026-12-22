/**
 * What each operation gives for a null field, an empty path, and a null or empty argument.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ltree from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

const nullRow = 1;
const emptyRow = 2;
const pathRow = 3;

describe('ltree operations on null and empty values', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    db = postgres({ contract, url: database.connectionString, extensions: [ltree] });
    await db.orm.public.Category.createAndCount([
      { id: nullRow, name: 'null', path: 'Top', movedFrom: null },
      { id: emptyRow, name: 'empty', path: 'Top', movedFrom: '' },
      { id: pathRow, name: 'path', path: 'Top', movedFrom: 'Top.Science' },
    ]);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  const valuesFor = async (id: number) => {
    const plan = db.sql.public.category
      .select((f, fns) => ({
        isAncestorOf: fns.isAncestorOf(f.movedFrom, 'Top.Science'),
        isDescendantOf: fns.isDescendantOf(f.movedFrom, 'Top.Science'),
        matchesLquery: fns.matchesLquery(f.movedFrom, 'Top.*'),
        matchesLtxtquery: fns.matchesLtxtquery(f.movedFrom, 'Science'),
        nlevel: fns.nlevel(f.movedFrom),
      }))
      .where((f, fns) => fns.eq(f.id, id))
      .build();
    return db.query(plan).toArray();
  };

  const starts = {
    subpath: (id: number) =>
      db.sql.public.category
        .select('v', (f, fns) => fns.subpath(f.movedFrom, 0))
        .where((f, fns) => fns.eq(f.id, id))
        .build(),
    subpathWithLength: (id: number) =>
      db.sql.public.category
        .select('v', (f, fns) => fns.subpath(f.movedFrom, 0, 1))
        .where((f, fns) => fns.eq(f.id, id))
        .build(),
    subltree: (id: number) =>
      db.sql.public.category
        .select('v', (f, fns) => fns.subltree(f.movedFrom, 0, 1))
        .where((f, fns) => fns.eq(f.id, id))
        .build(),
  };

  const failureOf = (query: PromiseLike<unknown>) =>
    Promise.resolve(query).then(
      () => undefined,
      (error: unknown) => error,
    );

  it('gives null for a null field', async () => {
    expect(await valuesFor(nullRow)).toEqual([
      {
        isAncestorOf: null,
        isDescendantOf: null,
        matchesLquery: null,
        matchesLtxtquery: null,
        nlevel: null,
      },
    ]);
    for (const plan of Object.values(starts)) {
      expect(await db.query(plan(nullRow)).toArray()).toEqual([{ v: null }]);
    }
  });

  it('treats the empty path as an ancestor of every path, with no labels', async () => {
    expect(await valuesFor(emptyRow)).toEqual([
      {
        isAncestorOf: true,
        isDescendantOf: false,
        matchesLquery: false,
        matchesLtxtquery: false,
        nlevel: 0,
      },
    ]);
  });

  it('fails subpath and subltree on the empty path', async () => {
    for (const plan of Object.values(starts)) {
      expect(await failureOf(db.query(plan(emptyRow)).toArray())).toMatchObject({
        name: 'SqlQueryError',
        sqlState: '22023',
        message: 'invalid positions',
      });
    }
  });

  it('gives null for a null argument', async () => {
    const plan = db.sql.public.category
      .select((f, fns) => ({
        isAncestorOf: fns.isAncestorOf(f.path, null),
        isDescendantOf: fns.isDescendantOf(f.path, null),
        matchesLquery: fns.matchesLquery(f.path, null),
        matchesLtxtquery: fns.matchesLtxtquery(f.path, null),
      }))
      .where((f, fns) => fns.eq(f.id, pathRow))
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      { isAncestorOf: null, isDescendantOf: null, matchesLquery: null, matchesLtxtquery: null },
    ]);
  });

  it('compares with an empty path argument, and fails on an empty pattern', async () => {
    const category = db.orm.public.Category;
    const plan = db.sql.public.category
      .select((f, fns) => ({
        isAncestorOf: fns.isAncestorOf(f.path, ''),
        isDescendantOf: fns.isDescendantOf(f.path, ''),
      }))
      .where((f, fns) => fns.eq(f.id, pathRow))
      .build();
    const syntaxError = expect.objectContaining({ name: 'SqlQueryError', sqlState: '42601' });

    expect({
      paths: await db.query(plan).toArray(),
      lquery: await failureOf(category.where((c) => c.path.matchesLquery('')).all()),
      ltxtquery: await failureOf(category.where((c) => c.path.matchesLtxtquery('')).all()),
    }).toEqual({
      paths: [{ isAncestorOf: false, isDescendantOf: true }],
      lquery: syntaxError,
      ltxtquery: syntaxError,
    });
  });
});
