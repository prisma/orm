import { ParamRef } from '@internal/sql-relational-core/ast';
import { param } from '@internal/sql-relational-core/expression';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from '../src/exports/runtime';
import { dateJsDateContract } from './fixtures/date-js-date-contract';

describe('PostgreSQL calendar dates represented by JavaScript Date', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>> | undefined;
  let pool: Pool;
  let db: ReturnType<typeof postgres<typeof dateJsDateContract>>;
  let created = false;

  beforeAll(async () => {
    let connectionString = process.env['POSTGRES_DATE_JS_DATE_TEST_URL'];
    if (connectionString === undefined) {
      database = await createDevDatabase();
      connectionString = database.connectionString;
    }
    pool = new Pool({ connectionString, max: 2 });
    db = postgres({ contract: dateJsDateContract, pg: pool, verifyMarker: false });
    await pool.query(`CREATE TABLE "CalendarDate" (
      id INT PRIMARY KEY, day DATE NOT NULL, optional DATE, days DATE[] NOT NULL
    ); CREATE TABLE "CalendarEvent" (
      id INT PRIMARY KEY, "dateId" INT NOT NULL REFERENCES "CalendarDate"(id)
    )`);
    created = true;
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await pool.query('TRUNCATE "CalendarEvent", "CalendarDate"');
  });

  afterAll(async () => {
    if (created) await pool.query('DROP TABLE "CalendarEvent", "CalendarDate"');
    await db?.close();
    await pool?.end();
    await database?.close();
  }, timeouts.databaseOperation);

  it.each(['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles'])(
    'uses the UTC calendar day independently of the session zone %s',
    async (zone) => {
      const day = new Date('2024-02-29T00:00:00.000Z');
      await db.transaction(async (tx) => {
        await tx
          .query(
            tx.raw.sql`SELECT set_config('TimeZone', ${zone}, true) AS zone`
              .returnsRow({ zone: 'pg/text@1' })
              .build(),
          )
          .toArray();
        await expect(
          tx.orm.public.CalendarDate.create({
            id: 1,
            day: new Date('2024-03-01T01:30:00+02:00'),
            optional: null,
            days: [day, null, new Date('2024-02-29T23:30:00-08:00')],
          }),
        ).resolves.toEqual({
          id: 1,
          day,
          optional: null,
          days: [day, null, new Date('2024-03-01T00:00:00.000Z')],
        });
        await expect(
          tx.orm.public.CalendarDate.where({ day }).select('id', 'day').all(),
        ).resolves.toEqual([{ id: 1, day }]);
      });
    },
  );

  it('decodes scalar and array dates consistently through relation JSON projection', async () => {
    const day = new Date('0000-01-01T00:00:00.000Z');
    await db.orm.public.CalendarDate.create({ id: 1, day, optional: day, days: [day, null] });
    await db.orm.public.CalendarEvent.create({ id: 10, dateId: 1 });
    await expect(
      db.orm.public.CalendarEvent.select('id')
        .include('calendar', (calendar) => calendar.select('day', 'optional', 'days'))
        .all(),
    ).resolves.toEqual([{ id: 10, calendar: { day, optional: day, days: [day, null] } }]);
  });

  it('binds and returns raw date scalars, nullable fields and arrays without Temporal', async () => {
    const day = new Date('+012026-01-02T00:00:00.000Z');
    const plan = db.raw.sql`SELECT ${param(day, { codecId: 'pg/date-date@1' })} AS day,
      NULL::date AS optional,
      ${ParamRef.of([day, null], { codec: { codecId: 'pg/date-date@1', many: true } })} AS days`
      .returnsRow({
        day: 'pg/date-date@1',
        optional: { codecId: 'pg/date-date@1', nullable: true },
        days: { codecId: 'pg/date-date@1', codec: { codecId: 'pg/date-date@1', many: true } },
      })
      .build();
    await expect(db.query(plan).toArray()).resolves.toEqual([
      { day, optional: null, days: [day, null] },
    ]);
  });

  it('keeps min and max in the date representation and rejects infinity', async () => {
    await db.orm.public.CalendarDate.createAll([
      { id: 1, day: new Date('2000-02-29T00:00:00.000Z'), optional: null, days: [] },
      { id: 2, day: new Date('2024-02-29T00:00:00.000Z'), optional: null, days: [] },
    ]);
    await expect(
      db
        .query(
          db.raw.sql`SELECT min(day) AS first, max(day) AS last FROM "CalendarDate"`
            .returnsRow({ first: 'pg/date-date@1', last: 'pg/date-date@1' })
            .build(),
        )
        .toArray(),
    ).resolves.toEqual([
      { first: new Date('2000-02-29T00:00:00.000Z'), last: new Date('2024-02-29T00:00:00.000Z') },
    ]);
    await expect(
      db
        .query(
          db.raw.sql`SELECT 'infinity'::date AS day`.returnsRow({ day: 'pg/date-date@1' }).build(),
        )
        .toArray(),
    ).rejects.toThrow();
  });
});
