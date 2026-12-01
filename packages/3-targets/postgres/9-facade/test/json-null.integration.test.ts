import { createDevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres, { JsonNull } from '../src/exports/runtime';
import { JsonNull as ServerlessJsonNull } from '../src/exports/serverless';
import { jsonNullContract } from './fixtures/json-null-contract';

describe('native PostgreSQL JSON null', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>> | undefined;
  let pool: Pool;
  let db: ReturnType<typeof postgres<typeof jsonNullContract>>;
  let created = false;

  beforeAll(async () => {
    let connectionString = process.env['POSTGRES_JSON_NULL_TEST_URL'];
    if (connectionString === undefined) {
      database = await createDevDatabase();
      connectionString = database.connectionString;
    }
    pool = new Pool({ connectionString, max: 2 });
    db = postgres({ contract: jsonNullContract, pg: pool, verifyMarker: false });
    await pool.query(`CREATE TABLE "JsonNullProbe" (
      id INT PRIMARY KEY, required JSONB NOT NULL, payload JSONB, plain JSON, items JSONB[] NOT NULL
    )`);
    created = true;
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await pool.query('DELETE FROM "JsonNullProbe"');
  });
  afterAll(async () => {
    if (created) await pool.query('DROP TABLE "JsonNullProbe"');
    await db?.close();
    await pool?.end();
    await database?.close();
  }, timeouts.databaseOperation);

  it('writes JSON null in JSON/JSONB columns and keeps SQL-null array elements distinct', async () => {
    expect(ServerlessJsonNull).toBe(JsonNull);
    const row = await db.orm.public.JsonNullProbe.create({
      id: 1,
      required: JsonNull,
      payload: JsonNull,
      plain: JsonNull,
      items: [JsonNull, null, { nested: null }],
    });
    expect(row).toEqual({
      id: 1,
      required: null,
      payload: null,
      plain: null,
      items: [null, null, { nested: null }],
    });
    const stored = await pool.query(`SELECT
      required IS NULL AS required_sql_null, jsonb_typeof(required) AS required_type,
      payload IS NULL AS payload_sql_null, jsonb_typeof(payload) AS payload_type,
      plain IS NULL AS plain_sql_null, json_typeof(plain) AS plain_type,
      items[1] IS NULL AS first_sql_null, jsonb_typeof(items[1]) AS first_type,
      items[2] IS NULL AS second_sql_null FROM "JsonNullProbe" WHERE id = 1`);
    expect(stored.rows).toEqual([
      {
        required_sql_null: false,
        required_type: 'null',
        payload_sql_null: false,
        payload_type: 'null',
        plain_sql_null: false,
        plain_type: 'null',
        first_sql_null: false,
        first_type: 'null',
        second_sql_null: true,
      },
    ]);
  });

  it('preserves the distinction through bulk writes, filters, updates and prepared parameters', async () => {
    await db.orm.public.JsonNullProbe.createAll([
      { id: 1, required: JsonNull, payload: JsonNull, plain: JsonNull, items: [] },
      { id: 2, required: {}, payload: null, plain: null, items: [] },
      { id: 3, required: { nested: null }, payload: 'null', plain: 'null', items: [] },
    ]);
    await expect(
      db.orm.public.JsonNullProbe.where({ payload: JsonNull }).select('id').all(),
    ).resolves.toEqual([{ id: 1 }]);
    await expect(
      db.orm.public.JsonNullProbe.where({ payload: null }).select('id').all(),
    ).resolves.toEqual([{ id: 2 }]);
    await db.orm.public.JsonNullProbe.where({ id: 2 }).update({
      payload: JsonNull,
      plain: JsonNull,
    });
    await db.orm.public.JsonNullProbe.where({ id: 1 }).update({ payload: null, plain: null });
    const byPayload = await db.prepare({ value: 'pg/jsonb@1' }, (params) =>
      db.sql.public.JsonNullProbe.select('id')
        .where((fields, fns) => fns.eq(fields.payload, params.value))
        .build(),
    );
    await expect(byPayload.query(db.runtime(), { value: JsonNull }).toArray()).resolves.toEqual([
      { id: 2 },
    ]);
    await expect(byPayload.query(db.runtime(), { value: 'null' }).toArray()).resolves.toEqual([
      { id: 3 },
    ]);
  });
});
