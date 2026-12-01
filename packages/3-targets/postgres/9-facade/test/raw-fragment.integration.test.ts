import { param } from '@internal/sql-relational-core/expression';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import postgres, { JsonNull } from '../src/exports/runtime';
import { jsonNullContract } from './fixtures/json-null-contract';

describe('native PostgreSQL raw SQL fragments', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>> | undefined;
  let pool: Pool;
  let db: ReturnType<typeof postgres<typeof jsonNullContract>>;

  beforeAll(async () => {
    let connectionString = process.env['POSTGRES_RAW_FRAGMENT_TEST_URL'];
    if (connectionString === undefined) {
      database = await createDevDatabase();
      connectionString = database.connectionString;
    }
    pool = new Pool({ connectionString, max: 2 });
    db = postgres({ contract: jsonNullContract, pg: pool, verifyMarker: false });
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await db?.close();
    await pool?.end();
    await database?.close();
  }, timeouts.databaseOperation);

  it('renders and executes nested clauses with ordered bind slots and no SQL interpolation', async () => {
    const sql = db.raw.sql;
    const payload = "'); SELECT 'injected'; --";
    const records = sql.join([
      sql`(${11}::int4, ${payload}::text)`,
      sql`(${22}::int4, ${'safe'}::text)`,
    ]);
    const condition = sql.fragment`WHERE id IN (${sql.join([11, 22])})`;
    const plan =
      sql`SELECT id, label FROM (VALUES ${records}) AS values_table(id, label) ${condition}${sql.empty} ${sql.raw('ORDER BY id')}`
        .returnsRow({ id: 'pg/int4@1', label: 'pg/text@1' })
        .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT id, label FROM (VALUES ($1::int4, $2::text),($3::int4, $4::text)) AS values_table(id, label) WHERE id IN ($5,$6) ORDER BY id',
      params: [11, payload, 22, 'safe', 11, 22],
    });
    await expect(db.query(plan).toArray()).resolves.toEqual([
      { id: 11, label: payload },
      { id: 22, label: 'safe' },
    ]);
  });

  it('keeps explicit codec bindings when fragments are joined and reused', async () => {
    const sql = db.raw.sql;
    const kind = sql.fragment`jsonb_typeof(${param(JsonNull, { codecId: 'pg/jsonb@1' })})`;
    const projections = sql.join([sql`${kind} AS first`, sql`${kind} AS second`], ', ');
    const plan = sql`SELECT ${projections}`
      .returnsRow({ first: 'pg/text@1', second: 'pg/text@1' })
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT jsonb_typeof($1::jsonb) AS first, jsonb_typeof($1::jsonb) AS second',
      params: [JsonNull],
    });
    await expect(db.query(plan).toArray()).resolves.toEqual([{ first: 'null', second: 'null' }]);
  });

  it('decodes raw arrays and keeps their typed shape through a nested query', async () => {
    const sql = db.raw.sql;
    const source = sql`SELECT ARRAY['alpha', NULL]::text[] AS names,
      ARRAY[9007199254740993, NULL]::int8[] AS amounts,
      NULL::int4[] AS optional, ARRAY[]::int4[] AS empty`.returnsRow({
      names: { codecId: 'pg/text@1', codec: { codecId: 'pg/text@1', many: true as const } },
      amounts: { codecId: 'pg/int8@1', codec: { codecId: 'pg/int8@1', many: true as const } },
      optional: {
        codecId: 'pg/int4@1',
        nullable: true,
        codec: { codecId: 'pg/int4@1', many: true as const },
      },
      empty: { codecId: 'pg/int4@1', codec: { codecId: 'pg/int4@1', many: true as const } },
    });
    const rows = await db
      .query(
        sql`SELECT * FROM (${source}) source`
          .returnsRow({
            names: source.returns.names,
            amounts: source.returns.amounts,
            optional: source.returns.optional,
            empty: source.returns.empty,
          })
          .build(),
      )
      .toArray();
    expectTypeOf(rows).toEqualTypeOf<
      {
        names: (string | null)[];
        amounts: (bigint | null)[];
        optional: (number | null)[] | null;
        empty: (number | null)[];
      }[]
    >();
    expect(rows).toEqual([
      {
        names: ['alpha', null],
        amounts: [9007199254740993n, null],
        optional: null,
        empty: [],
      },
    ]);
  });

  it('binds every occurrence of a reused prepared fragment on each execution', async () => {
    const sql = db.raw.sql;
    const prepared = await db.prepare({ value: 'pg/text@1' }, (parameters) => {
      const value = sql.fragment`${parameters.value}::text`;
      return sql`SELECT ${value} AS first, ${value} AS second`
        .returnsRow({ first: 'pg/text@1', second: 'pg/text@1' })
        .build();
    });
    for (const value of ['first execution', 'second execution']) {
      await expect(prepared.query(db.runtime(), { value }).toArray()).resolves.toEqual([
        { first: value, second: value },
      ]);
    }
  });
});
