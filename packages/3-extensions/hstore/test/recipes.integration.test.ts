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
      p.attributes.hstoreGet('colour').eq('red'),
    ).all();
    const byColour = await db.orm.public.Product.orderBy((p) =>
      p.attributes.hstoreGet('colour').asc(),
    ).all();
    const sized = await db.orm.public.Product.where((p) => p.attributes.hstoreHasKey('size')).all();
    const both = await db.orm.public.Product.where((p) =>
      p.attributes.hstoreHasAllKeys(['colour', 'size']),
    ).all();
    const either = await db.orm.public.Product.where((p) =>
      p.attributes.hstoreHasAnyKeys(['size', 'material']),
    ).all();
    const large = await db.orm.public.Product.where((p) =>
      p.attributes.hstoreContains({ size: 'XL' }),
    ).all();
    const plain = await db.orm.public.Product.where((p) =>
      p.attributes.hstoreContainedIn({ colour: 'blue', size: 'S' }),
    ).all();
    const onlyColour = await db.orm.public.Product.where((p, { fns }) =>
      fns.eq(fns.hstoreKeys(p.attributes), ['colour']),
    ).all();
    const allBlue = await db.orm.public.Product.where((p, { fns }) =>
      fns.eq(fns.hstoreValues(p.attributes), ['blue']),
    ).all();
    const exact = await db.orm.public.Product.where((p) =>
      p.attributes.hstoreToJsonb().eq({ colour: 'blue' }),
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

  it('matches an exact set of keys by requiring and counting them, not by comparing lists', async () => {
    const asList = await db.orm.public.Product.where((p, { fns }) =>
      fns.eq(fns.hstoreKeys(p.attributes), ['colour', 'size']),
    ).all();
    const exactly = await db.orm.public.Product.where((p) =>
      p.attributes.hstoreHasAllKeys(['colour', 'size']),
    )
      .where((p, { fns }) =>
        fns.raw`cardinality(akeys(${p.attributes})) = ${2}`.returns('pg/bool@1'),
      )
      .all();

    expect({ asList: ids(asList), exactly: ids(exactly) }).toEqual({ asList: [], exactly: [1] });
  });

  it('selects values in the SQL query builder', async () => {
    const plan = db.sql.public.product
      .select('id')
      .select((f, fns) => ({
        colour: fns.hstoreGet(f.attributes, 'colour'),
        keys: fns.hstoreKeys(f.attributes),
        values: fns.hstoreValues(f.attributes),
        json: fns.hstoreToJsonb(f.attributes),
      }))
      .where((f, fns) => fns.hstoreContains(f.attributes, { colour: 'red' }))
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
    ]);
  });

  it('refuses the comparisons the ORM offers on a list of keys, which is why they go through fns', async () => {
    await expect(
      db.orm.public.Product.where((p) => p.attributes.hstoreKeys().eq('colour')).all(),
    ).rejects.toMatchObject({ name: 'SqlQueryError', sqlState: '22P02' });
    expect(
      await db.orm.public.Product.where((p) => p.attributes.hstoreKeys().isNull()).all(),
    ).toEqual([]);
    expect(
      ids(await db.orm.public.Product.orderBy((p) => p.attributes.hstoreKeys().asc()).all()),
    ).toEqual([2, 1]);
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
    ).toMatchObject([{ size: null }]);
  });

  it('refuses null interpolated into raw SQL', async () => {
    await expect(async () =>
      db.orm.public.Product.where({ id: 2 }).updateAll((p, { fns }) => ({
        // @ts-expect-error null is not a value raw SQL can interpolate
        attributes: fns.raw`${p.attributes} || hstore(${'size'}, ${null})`.returns('pg/hstore@1'),
      })),
    ).rejects.toMatchObject({ code: 'RUNTIME.RAW_SQL_UNSUPPORTED_INTERPOLATION' });
  });

  it('compares values as text, so a number needs a cast', async () => {
    await db.orm.public.Product.create({ id: 3, name: 'brick', attributes: { weight: '10' } });
    await db.orm.public.Product.create({ id: 4, name: 'pebble', attributes: { weight: '9' } });

    const asText = await db.orm.public.Product.where((p) => p.attributes.hstoreHasKey('weight'))
      .orderBy((p) => p.attributes.hstoreGet('weight').asc())
      .all();
    const heavy = await db.orm.public.Product.where((p, { fns }) =>
      fns.raw`(${fns.hstoreGet(p.attributes, 'weight')})::int > ${9}`.returns('pg/bool@1'),
    ).all();

    expect({ asText: ids(asText), heavy: ids(heavy) }).toEqual({ asText: [3, 4], heavy: [3] });

    const byWeight = await db.orm.public.Product.orderBy((p, { fns }) =>
      fns.raw`(${fns.hstoreGet(p.attributes, 'weight')})::numeric`.returns('pg/numeric@1').asc(),
    ).all();
    expect({
      weighed: ids(byWeight).slice(0, 2),
      withoutWeight: ids(byWeight).slice(2).sort(),
    }).toEqual({ weighed: [4, 3], withoutWeight: [1, 2] });

    await db.orm.public.Product.create({ id: 5, name: 'slab', attributes: { weight: '10 kg' } });
    await expect(
      db.orm.public.Product.where((p, { fns }) =>
        fns.raw`(${fns.hstoreGet(p.attributes, 'weight')})::int > ${9}`.returns('pg/bool@1'),
      ).all(),
    ).rejects.toMatchObject({ name: 'SqlQueryError', sqlState: '22P02' });
  });

  it('lists every distinct key in use with raw SQL', async () => {
    await db.orm.public.Product.create({ id: 6, name: 'stone', attributes: { weight: '1' } });

    const keys = await db
      .query(
        db.raw.sql`SELECT DISTINCT skeys(attributes) AS key FROM product ORDER BY key`
          .returnsRow({ key: 'pg/text@1' })
          .build(),
      )
      .toArray();

    expect(keys).toEqual([{ key: 'colour' }, { key: 'size' }, { key: 'weight' }]);
  });
});
