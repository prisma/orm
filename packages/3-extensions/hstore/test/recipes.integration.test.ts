/**
 * The README's examples against a real database: each operation in the ORM client, the SQL query builder example, and setting and removing one key.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import hstore from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

type Database = Awaited<ReturnType<typeof createDevDatabase>>;

describe('the README examples', { concurrent: false, timeout: timeouts.spinUpPpgDev }, () => {
  let database: Database;
  let db: ReturnType<typeof postgres<typeof contract>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    const control = await controlClient(database.connectionString);
    const init = await control.dbInit(contract);
    await control.close();
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    db = postgres({ contract, url: database.connectionString, extensions: [hstore] });
    await db.orm.public.Product.create({
      id: 1,
      name: 'shirt',
      attributes: { colour: 'red', size: 'XL' },
    });
    await db.orm.public.Product.create({ id: 2, name: 'mug', attributes: { colour: 'blue' } });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  const ids = (rows: readonly { id: number }[]) => rows.map((row) => row.id);

  it('filters and orders with each operation in the ORM', async () => {
    const red = await db.orm.public.Product.where((p) =>
      p.attributes.get('colour').eq('red'),
    ).all();
    const byColour = await db.orm.public.Product.orderBy((p) =>
      p.attributes.get('colour').asc(),
    ).all();
    const sized = await db.orm.public.Product.where((p) => p.attributes.hasKey('size')).all();
    const both = await db.orm.public.Product.where((p) =>
      p.attributes.hasAllKeys(['colour', 'size']),
    ).all();
    const either = await db.orm.public.Product.where((p) =>
      p.attributes.hasAnyKeys(['size', 'material']),
    ).all();
    const large = await db.orm.public.Product.where((p) =>
      p.attributes.contains({ size: 'XL' }),
    ).all();
    const plain = await db.orm.public.Product.where((p) =>
      p.attributes.containedIn({ colour: 'blue', size: 'S' }),
    ).all();
    const onlyColour = await db.orm.public.Product.where((p, { fns }) =>
      fns.eq(fns.keys(p.attributes), ['colour']),
    ).all();
    const allBlue = await db.orm.public.Product.where((p, { fns }) =>
      fns.eq(fns.values(p.attributes), ['blue']),
    ).all();
    const exact = await db.orm.public.Product.where((p) =>
      p.attributes.toJsonb().eq({ colour: 'blue' }),
    ).all();

    expect({
      red: ids(red),
      byColour: ids(byColour),
      sized: ids(sized),
      both: ids(both),
      either: ids(either),
      large: ids(large),
      plain: ids(plain),
      onlyColour: ids(onlyColour),
      allBlue: ids(allBlue),
      exact: ids(exact),
    }).toEqual({
      red: [1],
      byColour: [2, 1],
      sized: [1],
      both: [1],
      either: [1],
      large: [1],
      plain: [2],
      onlyColour: [2],
      allBlue: [2],
      exact: [2],
    });
  });

  it('selects values in the SQL query builder', async () => {
    const plan = db.sql.public.product
      .select('id')
      .select((f, fns) => ({
        colour: fns.get(f.attributes, 'colour'),
        keys: fns.keys(f.attributes),
        values: fns.values(f.attributes),
        json: fns.toJsonb(f.attributes),
      }))
      .orderBy('id')
      .build();
    const rows = await db.query(plan).toArray();

    expect(rows).toEqual([
      {
        id: 1,
        colour: 'red',
        keys: ['size', 'colour'],
        values: ['XL', 'red'],
        json: { colour: 'red', size: 'XL' },
      },
      { id: 2, colour: 'blue', keys: ['colour'], values: ['blue'], json: { colour: 'blue' } },
    ]);
  });

  it('refuses the comparisons the ORM offers on a list of keys, which is why they go through fns', async () => {
    await expect(
      db.orm.public.Product.where((p) => p.attributes.keys().eq('colour')).all(),
    ).rejects.toMatchObject({ name: 'SqlQueryError', sqlState: '22P02' });
    expect(await db.orm.public.Product.where((p) => p.attributes.keys().isNull()).all()).toEqual(
      [],
    );
  });

  it('sets and removes one key without reading the row first', async () => {
    const attributesOf = async () =>
      (await db.orm.public.Product.where({ id: 2 }).all()).map((row) => row.attributes);

    await db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
      attributes: fns.raw`${p.attributes} || hstore(${'size'}, ${'M'})`.returns('pg/hstore@1'),
    }));
    const added = await attributesOf();
    await db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
      attributes: fns.raw`${p.attributes} || hstore(${'colour'}, ${'green'})`.returns(
        'pg/hstore@1',
      ),
    }));
    const replaced = await attributesOf();
    await db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
      attributes: fns.raw`delete(${p.attributes}, ${'size'}::text)`.returns('pg/hstore@1'),
    }));
    const removed = await attributesOf();

    expect({ added, replaced, removed }).toEqual({
      added: [{ colour: 'blue', size: 'M' }],
      replaced: [{ colour: 'green', size: 'M' }],
      removed: [{ colour: 'green' }],
    });
  });

  it('sets a key to null with NULL written in the SQL', async () => {
    await db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
      attributes: fns.raw`${p.attributes} || hstore(${'size'}, NULL)`.returns('pg/hstore@1'),
    }));

    expect(
      (await db.orm.public.Product.where({ id: 2 }).all()).map((row) => row.attributes),
    ).toEqual([{ colour: 'green', size: null }]);
  });

  it('compares values as text, so a number needs a cast', async () => {
    await db.orm.public.Product.create({ id: 3, name: 'brick', attributes: { weight: '10' } });
    await db.orm.public.Product.create({ id: 4, name: 'pebble', attributes: { weight: '9' } });

    const asText = await db.orm.public.Product.where((p) => p.attributes.hasKey('weight'))
      .orderBy((p) => p.attributes.get('weight').asc())
      .all();
    const heavy = await db.orm.public.Product.where((p, { fns }) =>
      fns.raw`(${fns.get(p.attributes, 'weight')})::int > ${9}`.returns('pg/bool@1'),
    ).all();

    expect({ asText: ids(asText), heavy: ids(heavy) }).toEqual({ asText: [3, 4], heavy: [3] });

    await db.orm.public.Product.create({ id: 5, name: 'slab', attributes: { weight: '10 kg' } });
    await expect(
      db.orm.public.Product.where((p, { fns }) =>
        fns.raw`(${fns.get(p.attributes, 'weight')})::int > ${9}`.returns('pg/bool@1'),
      ).all(),
    ).rejects.toMatchObject({ name: 'SqlQueryError', sqlState: '22P02' });
  });
});
