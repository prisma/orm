/**
 * hstore against a real database: `db init` creates the extension, the hstore columns and the GIN and GiST indexes from the contract, a second plan is empty, values round-trip, each operation returns what PostgreSQL computes, and each index serves `hstoreContains` and `hstoreHasKey`.
 */

import postgres from '@internal/postgres/runtime';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatHstore } from '../src/core/hstore-text';
import type { Hstore } from '../src/core/hstore-value';
import hstore from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { controlClient } from './helpers/control';

type Database = Awaited<ReturnType<typeof createDevDatabase>>;

const products = [
  { id: 1, name: 'shirt', attributes: { colour: 'red', size: 'XL' }, overrides: { colour: 'red' } },
  { id: 2, name: 'mug', attributes: { colour: 'blue', note: null }, overrides: null },
  { id: 3, name: 'blank', attributes: {}, overrides: {} },
  {
    id: 4,
    name: 'odd',
    attributes: Object.fromEntries([
      ['', ''],
      ['NULL', 'NULL'],
      ['q"k\\', 'a, "b"=>\\'],
      ['ünï 😀', 'line\nbreak'],
      ['__proto__', 'p'],
      ['constructor', 'c'],
    ]),
    overrides: { '': null },
  },
];

/** Every `Index Name` anywhere in an EXPLAIN plan tree. */
function indexNames(node: unknown): readonly string[] {
  if (Array.isArray(node)) return node.flatMap(indexNames);
  if (node === null || typeof node !== 'object') return [];
  const record: Record<string, unknown> = { ...node };
  const own = typeof record['Index Name'] === 'string' ? [record['Index Name']] : [];
  return [...own, ...Object.values(record).flatMap(indexNames)];
}

const sortedEntries = (value: Record<string, string | null> | null) =>
  value === null ? null : Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));

describe('hstore against a database', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Database;
  let db: ReturnType<typeof postgres<typeof contract>>;
  let control: Awaited<ReturnType<typeof controlClient>>;
  let init: Awaited<ReturnType<typeof control.dbInit>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    control = await controlClient(database.connectionString);
    init = await control.dbInit(contract);
    db = postgres({ contract, url: database.connectionString, extensions: [hstore] });
    await db.orm.public.Product.createAndCount(products);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  const ids = (query: ReturnType<typeof db.orm.public.Product.where>) =>
    query
      .select('id')
      .orderBy((c) => c.id.asc())
      .all()
      .then((rows) => rows.map((row) => row.id));

  it('creates the columns and both indexes, verifies clean, and plans nothing more', async () => {
    if (!init.ok) expect.unreachable(JSON.stringify(init.failure, null, 2));
    const indexes = await withClient(database.connectionString, (client) =>
      client.query<{ indexdef: string }>(
        "SELECT indexdef FROM pg_indexes WHERE tablename = 'product' AND indexname <> 'product_pkey' ORDER BY indexname",
      ),
    );
    const update = await control.planUpdate(contract);
    const verified = await control.verify(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    if (!verified.ok) expect.unreachable(JSON.stringify(verified.failure, null, 2));

    expect({
      indexes: indexes.rows.map((row) => row.indexdef),
      secondPlan: update.value.plan.operations,
      issues: [...verified.value.schemaResults.values()].flatMap((result) => result.schema.issues),
    }).toEqual({
      indexes: [
        expect.stringMatching(
          /^CREATE INDEX product_attributes_[0-9a-f]{8} ON public\.product USING gin \(attributes\)$/,
        ),
        expect.stringMatching(
          /^CREATE INDEX product_overrides_[0-9a-f]{8} ON public\.product USING gist \(overrides\)$/,
        ),
      ],
      secondPlan: [],
      issues: [],
    });
  });

  it('reads each value back as written, including an empty hstore and special keys', async () => {
    const rows = await db.orm.public.Product.select('attributes', 'overrides')
      .orderBy((c) => c.id.asc())
      .all();

    expect(
      rows.map((row) => [sortedEntries(row.attributes), sortedEntries(row.overrides)]),
    ).toEqual(products.map((row) => [sortedEntries(row.attributes), sortedEntries(row.overrides)]));
  });

  it('compares with eq and in, whatever order the keys are written in', async () => {
    const product = db.orm.public.Product;

    expect({
      eq: await ids(product.where((c) => c.attributes.eq({ size: 'XL', colour: 'red' }))),
      empty: await ids(product.where((c) => c.attributes.eq({}))),
      in: await ids(product.where((c) => c.attributes.in([{}, { note: null, colour: 'blue' }]))),
    }).toEqual({ eq: [1], empty: [3], in: [2, 3] });
  });

  it('filters with each predicate, including empty operands and a null column', async () => {
    const product = db.orm.public.Product;

    expect({
      hasKey: await ids(product.where((c) => c.attributes.hstoreHasKey('colour'))),
      hasKeyOfNullValue: await ids(product.where((c) => c.attributes.hstoreHasKey('note'))),
      hasEmptyKey: await ids(product.where((c) => c.attributes.hstoreHasKey(''))),
      hasAllKeys: await ids(
        product.where((c) => c.attributes.hstoreHasAllKeys(['colour', 'size'])),
      ),
      hasAllOfNone: await ids(product.where((c) => c.attributes.hstoreHasAllKeys([]))),
      hasAnyKeys: await ids(product.where((c) => c.attributes.hstoreHasAnyKeys(['size', 'note']))),
      hasAnyOfNone: await ids(product.where((c) => c.attributes.hstoreHasAnyKeys([]))),
      contains: await ids(product.where((c) => c.attributes.hstoreContains({ colour: 'red' }))),
      containsNullValue: await ids(
        product.where((c) => c.attributes.hstoreContains({ note: null })),
      ),
      containsNothing: await ids(product.where((c) => c.attributes.hstoreContains({}))),
      containedIn: await ids(
        product.where((c) =>
          c.attributes.hstoreContainedIn({ colour: 'blue', note: null, extra: 'x' }),
        ),
      ),
      nullableColumn: await ids(product.where((c) => c.overrides.hstoreContainedIn({}))),
    }).toEqual({
      hasKey: [1, 2],
      hasKeyOfNullValue: [2],
      hasEmptyKey: [4],
      hasAllKeys: [1],
      hasAllOfNone: [1, 2, 3, 4],
      hasAnyKeys: [1, 2],
      hasAnyOfNone: [],
      contains: [1],
      containsNullValue: [2],
      containsNothing: [1, 2, 3, 4],
      containedIn: [2, 3],
      nullableColumn: [3],
    });
  });

  it('computes hstoreGet, hstoreKeys, hstoreValues and hstoreToJsonb, for a missing key, a null value, an empty hstore and a null column', async () => {
    const plan = db.sql.public.product
      .select('id')
      .select((f, fns) => ({
        note: fns.hstoreGet(f.attributes, 'note'),
        colour: fns.hstoreGet(f.attributes, 'colour'),
        keys: fns.hstoreKeys(f.attributes),
        values: fns.hstoreValues(f.attributes),
        json: fns.hstoreToJsonb(f.attributes),
        overrideKeys: fns.hstoreKeys(f.overrides),
        overrideJson: fns.hstoreToJsonb(f.overrides),
      }))
      .where((f, fns) => fns.lte(f.id, 3))
      .orderBy('id')
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      {
        id: 1,
        note: null,
        colour: 'red',
        keys: ['size', 'colour'],
        values: ['XL', 'red'],
        json: { colour: 'red', size: 'XL' },
        overrideKeys: ['colour'],
        overrideJson: { colour: 'red' },
      },
      {
        id: 2,
        note: null,
        colour: 'blue',
        keys: ['note', 'colour'],
        values: [null, 'blue'],
        json: { colour: 'blue', note: null },
        overrideKeys: null,
        overrideJson: null,
      },
      {
        id: 3,
        note: null,
        colour: null,
        keys: [],
        values: [],
        json: {},
        overrideKeys: [],
        overrideJson: {},
      },
    ]);
  });

  it('gives null for a null field or a null argument, and ignores a null in a list of keys', async () => {
    const onNullField = db.sql.public.product
      .select('id')
      .select((f, fns) => ({
        get: fns.hstoreGet(f.overrides, 'colour'),
        hasKey: fns.hstoreHasKey(f.overrides, 'colour'),
        hasAllKeys: fns.hstoreHasAllKeys(f.overrides, ['colour']),
        hasAnyKeys: fns.hstoreHasAnyKeys(f.overrides, ['colour']),
        contains: fns.hstoreContains(f.overrides, {}),
        containedIn: fns.hstoreContainedIn(f.overrides, {}),
        keys: fns.hstoreKeys(f.overrides),
        values: fns.hstoreValues(f.overrides),
        json: fns.hstoreToJsonb(f.overrides),
      }))
      .where((f, fns) => fns.eq(f.id, 2))
      .build();
    const withNullArgument = db.sql.public.product
      .select('id')
      .select((f, fns) => ({
        get: fns.hstoreGet(f.attributes, null),
        hasKey: fns.hstoreHasKey(f.attributes, null),
        hasAllKeys: fns.hstoreHasAllKeys(f.attributes, fns.hstoreKeys(f.overrides)),
        hasAnyKeys: fns.hstoreHasAnyKeys(f.attributes, fns.hstoreKeys(f.overrides)),
        contains: fns.hstoreContains(f.attributes, f.overrides),
        containedIn: fns.hstoreContainedIn(f.attributes, f.overrides),
      }))
      .where((f, fns) => fns.eq(f.id, 2))
      .build();
    const withNullInTheList = db.sql.public.product
      .select('id')
      .select((f, fns) => {
        const colourAndNull = fns.hstoreValues(
          fns.raw`hstore(ARRAY['a', 'b'], ARRAY['colour', NULL])`.returns('pg/hstore@1'),
        );
        return {
          hasAllKeys: fns.hstoreHasAllKeys(f.attributes, colourAndNull),
          hasAnyKeys: fns.hstoreHasAnyKeys(f.attributes, colourAndNull),
        };
      })
      .where((f, fns) => fns.eq(f.id, 2))
      .build();

    expect({
      onNullField: await db.query(onNullField).toArray(),
      withNullArgument: await db.query(withNullArgument).toArray(),
      withNullInTheList: await db.query(withNullInTheList).toArray(),
    }).toEqual({
      onNullField: [
        {
          id: 2,
          get: null,
          hasKey: null,
          hasAllKeys: null,
          hasAnyKeys: null,
          contains: null,
          containedIn: null,
          keys: null,
          values: null,
          json: null,
        },
      ],
      withNullArgument: [
        {
          id: 2,
          get: null,
          hasKey: null,
          hasAllKeys: null,
          hasAnyKeys: null,
          contains: null,
          containedIn: null,
        },
      ],
      withNullInTheList: [{ id: 2, hasAllKeys: true, hasAnyKeys: true }],
    });
  });

  it('filters and orders by hstoreGet in the ORM, and compares a list of keys through fns', async () => {
    const product = db.orm.public.Product;

    expect({
      eq: await ids(product.where((c) => c.attributes.hstoreGet('colour').eq('red'))),
      missing: await ids(product.where((c) => c.attributes.hstoreGet('colour').isNull())),
      keys: await ids(product.where((c, { fns }) => fns.eq(fns.hstoreKeys(c.attributes), []))),
      ordered: (
        await product
          .select('id')
          .where((c) => c.attributes.hstoreHasKey('colour'))
          .orderBy((c) => c.attributes.hstoreGet('colour').asc())
          .all()
      ).map((row) => row.id),
    }).toEqual({ eq: [1], missing: [3, 4], keys: [3], ordered: [2, 1] });
  });

  it('keeps the grouping of raw SQL given as either operand, and of a result used inside raw SQL', async () => {
    const plan = db.sql.public.product
      .select('id')
      .select((f, fns) => {
        const more = fns.raw`${f.attributes} || 'extra=>1'::hstore`.returns('pg/hstore@1');
        const key = fns.raw`'col' || 'our'`.returns('pg/text@1');
        return {
          value: fns.hstoreGet(more, key),
          has: fns.hstoreHasKey(more, key),
          contains: fns.hstoreContains(more, more),
          text: fns.raw`${fns.hstoreGet(f.attributes, 'colour')} || '!'`.returns('pg/text@1'),
        };
      })
      .where((f, fns) => fns.eq(f.id, 1))
      .build();

    expect(await db.query(plan).toArray()).toEqual([
      { id: 1, value: 'red', has: true, contains: true, text: 'red!' },
    ]);
  });

  describe('with sequential scans disabled', () => {
    async function explainedIndexes(rendered: { sql: string; params: readonly unknown[] }) {
      return withClient(database.connectionString, async (client) => {
        await client.query('BEGIN');
        try {
          await client.query('SET LOCAL enable_seqscan = off');
          const result = await client.query(`EXPLAIN (FORMAT JSON) ${rendered.sql}`, [
            ...rendered.params,
          ]);
          return indexNames(result.rows[0]['QUERY PLAN']);
        } finally {
          await client.query('ROLLBACK');
        }
      });
    }

    const explained = (query: {
      prepared: { all(): { plan: Parameters<typeof db.toSql>[0] } };
    }) => {
      const { sql, params } = db.toSql(query.prepared.all().plan);
      return explainedIndexes({
        sql,
        params: params.map((param) =>
          param !== null && typeof param === 'object' && !Array.isArray(param)
            ? formatHstore(param as Hstore)
            : param,
        ),
      });
    };

    it('uses neither index for a comparison of one value got by key', async () => {
      const where = db.orm.public.Product.select('id');

      expect(
        await explained(where.where((c) => c.attributes.hstoreGet('colour').eq('red'))),
      ).toEqual([]);
    });

    it('uses each index for hstoreHasAllKeys and hstoreHasAnyKeys', async () => {
      const where = db.orm.public.Product.select('id');
      const gin = expect.stringMatching(/^product_attributes_[0-9a-f]{8}$/);
      const gist = expect.stringMatching(/^product_overrides_[0-9a-f]{8}$/);

      expect({
        ginAll: await explained(where.where((c) => c.attributes.hstoreHasAllKeys(['colour']))),
        ginAny: await explained(where.where((c) => c.attributes.hstoreHasAnyKeys(['colour']))),
        gistAll: await explained(where.where((c) => c.overrides.hstoreHasAllKeys(['colour']))),
        gistAny: await explained(where.where((c) => c.overrides.hstoreHasAnyKeys(['colour']))),
      }).toEqual({ ginAll: [gin], ginAny: [gin], gistAll: [gist], gistAny: [gist] });
    });

    it('uses the GIN index and the GiST index for hstoreContains and hstoreHasKey', async () => {
      const where = db.orm.public.Product.select('id');
      const gin = expect.stringMatching(/^product_attributes_[0-9a-f]{8}$/);
      const gist = expect.stringMatching(/^product_overrides_[0-9a-f]{8}$/);

      expect({
        ginContains: await explained(
          where.where((c) => c.attributes.hstoreContains({ colour: 'red' })),
        ),
        ginHasKey: await explained(where.where((c) => c.attributes.hstoreHasKey('colour'))),
        gistContains: await explained(
          where.where((c) => c.overrides.hstoreContains({ colour: 'red' })),
        ),
        gistHasKey: await explained(where.where((c) => c.overrides.hstoreHasKey('colour'))),
      }).toEqual({
        ginContains: [gin],
        ginHasKey: [gin],
        gistContains: [gist],
        gistHasKey: [gist],
      });
    });
  });
});
