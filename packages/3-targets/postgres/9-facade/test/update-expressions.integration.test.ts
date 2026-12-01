import { ColumnRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres, { JsonNull } from '../src/exports/runtime';
import { updateExpressionContract } from './fixtures/update-expression-contract';

describe('PostgreSQL atomic ORM update expressions', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>> | undefined;
  let pool: Pool;
  let db: ReturnType<typeof postgres<typeof updateExpressionContract>>;
  let created = false;

  beforeAll(async () => {
    let connectionString = process.env['POSTGRES_UPDATE_EXPRESSION_TEST_URL'];
    if (connectionString === undefined) {
      database = await createDevDatabase();
      connectionString = database.connectionString;
    }
    pool = new Pool({ connectionString, max: 8 });
    db = postgres({ contract: updateExpressionContract, pg: pool, verifyMarker: false });
    await pool.query(`CREATE TABLE "AtomicTenant" (id INT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE "AtomicCounter" (
        id INT PRIMARY KEY, "tenantId" INT NOT NULL REFERENCES "AtomicTenant"(id),
        value INT NOT NULL, balance BIGINT NOT NULL, label TEXT NOT NULL,
        payload JSONB, tags TEXT[] NOT NULL, "looseTags" TEXT[] NOT NULL
      );
      INSERT INTO "AtomicTenant" VALUES (1, 'One'), (2, 'Two')`);
    created = true;
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    await pool.query('DELETE FROM "AtomicCounter"');
    await db.orm.public.AtomicCounter.create({
      id: 1,
      tenantId: 1,
      value: 0,
      balance: 9007199254740993n,
      label: 'Before',
      payload: { retained: true },
      tags: ['one', 'two'],
      looseTags: [null],
    });
  });

  afterAll(async () => {
    if (created) await pool.query('DROP TABLE "AtomicCounter"; DROP TABLE "AtomicTenant"');
    await db?.close();
    await pool?.end();
    await database?.close();
  }, timeouts.databaseOperation);

  it('preserves every concurrent increment and exact bigint balances', async () => {
    const updates = await Promise.all(
      Array.from({ length: 40 }, () =>
        db.orm.public.AtomicCounter.whereUnique({ id: 1 })
          .where({ tenantId: 1 })
          .select('value', 'balance')
          .updateOrThrow((counter, { fns }) => ({
            value: fns.raw`${counter.value} + 1`.returns('pg/int4@1'),
            balance: fns.raw`${counter.balance} + ${1n}`.returns('pg/int8@1'),
          })),
      ),
    );
    expect(updates.map((row) => row.value).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 40 }, (_, index) => index + 1),
    );
    expect(
      await db.orm.public.AtomicCounter.whereUnique({ id: 1 })
        .select('value', 'balance', 'label', 'payload', 'tags')
        .firstOrThrow(),
    ).toEqual({
      value: 40,
      balance: 9007199254741033n,
      label: 'Before',
      payload: { retained: true },
      tags: ['one', 'two'],
    });
  });

  it('refuses a cross-tenant write and returns the selected required row after a valid write', async () => {
    await expect(
      db.orm.public.AtomicCounter.whereUnique({ id: 1 })
        .where({ tenantId: 2 })
        .select('value')
        .updateOrThrow((counter, { fns }) => ({
          value: fns.raw`${counter.value} + 1`.returns('pg/int4@1'),
        })),
    ).rejects.toMatchObject({ code: 'RUNTIME.NO_ROWS' });
    expect(
      await db.orm.public.AtomicCounter.whereUnique({ id: 1 })
        .where({ tenantId: 1 })
        .select('value', 'label')
        .updateOrThrow((counter, { fns }) => ({
          value: fns.raw`${counter.value} + 2`.returns('pg/int4@1'),
          label: 'After',
        })),
    ).toEqual({ value: 2, label: 'After' });
  });

  it('keeps JSON null, SQL null, omitted fields and arrays distinct from expressions', async () => {
    expect(
      await db.orm.public.AtomicCounter.whereUnique({ id: 1 })
        .select('payload', 'tags', 'label')
        .updateOrThrow((counter) => {
          expect(counter.tags.returnType).toMatchObject({
            codecId: 'pg/text@1',
            nullable: false,
            many: true,
          });
          return { payload: JsonNull, tags: counter.tags, label: undefined };
        }),
    ).toEqual({ payload: null, tags: ['one', 'two'], label: 'Before' });
    expect(
      (
        await pool.query(
          'SELECT payload IS NULL AS absent, jsonb_typeof(payload) AS kind FROM "AtomicCounter"',
        )
      ).rows,
    ).toEqual([{ absent: false, kind: 'null' }]);
    await db.orm.public.AtomicCounter.whereUnique({ id: 1 }).update(() => ({ payload: null }));
    expect(
      (await pool.query('SELECT payload IS NULL AS absent FROM "AtomicCounter"')).rows,
    ).toEqual([{ absent: true }]);
  });

  it('uses expressions in bulk counts and both upsert branches', async () => {
    expect(
      await db.orm.public.AtomicCounter.where({ tenantId: 1 }).updateAndCount(
        (counter, { fns }) => ({
          value: fns.raw`${counter.value} + 4`.returns('pg/int4@1'),
        }),
      ),
    ).toBe(1);
    expect(
      await db.orm.public.AtomicCounter.where({ tenantId: 2 }).updateAndCount(
        (counter, { fns }) => ({
          value: fns.raw`${counter.value} + 4`.returns('pg/int4@1'),
        }),
      ),
    ).toBe(0);
    for (const id of [1, 2]) {
      expect(
        await db.orm.public.AtomicCounter.select('id', 'value').upsert({
          create: {
            id,
            tenantId: 1,
            value: 10,
            balance: 0n,
            label: 'Created',
            payload: null,
            tags: [],
            looseTags: [],
          },
          update: (counter, { fns }) => ({
            value: fns.raw`${counter.value} + 3`.returns('pg/int4@1'),
          }),
        }),
      ).toEqual({ id, value: id === 1 ? 7 : 10 });
    }
  });

  it('preserves includes and nested relation updates around an atomic scalar write', async () => {
    expect(
      await db.orm.public.AtomicCounter.whereUnique({ id: 1 })
        .select('value')
        .include('tenant', (tenant) => tenant.select('id', 'name'))
        .updateOrThrow((counter, { fns }) => ({
          value: fns.raw`${counter.value} + 1`.returns('pg/int4@1'),
          tenant: (tenant) => tenant.connect({ id: 2 }),
        })),
    ).toEqual({ value: 1, tenant: { id: 2, name: 'Two' } });
  });

  it('never treats an expression passed to create as an executable assignment', async () => {
    const target = db.orm.public.AtomicCounter;
    const expression = db.raw.sql`1 + 1`.returns('pg/int4@1');
    await expect(
      Reflect.apply(target.create, target, [
        {
          id: 2,
          tenantId: 1,
          value: expression,
          balance: 0n,
          label: 'Invalid',
          payload: null,
          tags: [],
          looseTags: [],
        },
      ]),
    ).rejects.toBeInstanceOf(Error);
    expect(await target.whereUnique({ id: 2 }).select('id').first()).toBeNull();
  });

  it('rejects nullable array elements in a strict target and accepts widening', async () => {
    const target = db.orm.public.AtomicCounter.whereUnique({ id: 1 });
    await expect(
      Reflect.apply(target.update, target, [
        (counter: { looseTags: unknown }) => ({ tags: counter.looseTags }),
      ]),
    ).rejects.toMatchObject({ code: 'ORM.ARGUMENT_INVALID' });
    expect(
      await target
        .select('tags', 'looseTags')
        .updateOrThrow((counter) => ({ looseTags: counter.tags })),
    ).toEqual({ tags: ['one', 'two'], looseTags: ['one', 'two'] });
  });

  it('requires evidence for strict array elements and preserves SQL-builder field descriptors', async () => {
    const target = db.orm.public.AtomicCounter.whereUnique({ id: 1 });
    const unknownArray = new ExpressionImpl(ColumnRef.of('AtomicCounter', 'looseTags'), {
      codecId: 'pg/text@1',
      nullable: false,
      many: true,
    });
    await expect(
      Reflect.apply(target.update, target, [() => ({ tags: unknownArray })]),
    ).rejects.toMatchObject({ code: 'ORM.ARGUMENT_INVALID' });
    const plan = db.sql.public.AtomicCounter.select((fields) => {
      expect(fields.tags.returnType).toMatchObject({ many: true, elementNullable: false });
      expect(fields.looseTags.returnType).toMatchObject({ many: true, elementNullable: true });
      return { tags: fields.tags, looseTags: fields.looseTags };
    }).build();
    expect(await db.query(plan).toArray()).toEqual([{ tags: ['one', 'two'], looseTags: [null] }]);
  });
});
