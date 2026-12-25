/** Reads a SQLite view through the ORM client and the SQL query builder, from a contract that declares it in TypeScript. */
import { DatabaseSync } from 'node:sqlite';
import {
  defineContract,
  field,
  model,
  rel,
  sqlite3_39,
  sqliteDriver,
  type,
} from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';

const Customer = model('Customer', {
  fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
});
const Order = model('Order', {
  fields: {
    id: field.column(type.Int()).id(),
    customerId: field.column(type.Int()),
    price: field.column(type.Float()),
    paidAt: field.column(type.DateTime()),
  },
}).sql({ table: 'order' });
const Totals = model('Totals', {
  fields: {
    customerId: field.column(type.Int()).unique(),
    orders: field.column(type.BigInt()),
    spent: field.column(type.Float()).optional(),
    lastPaidAt: field.column(type.DateTime()),
  },
  relations: {
    customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
  },
}).sql({ view: 'totals' });
const PriceOfOrder = model('PriceOfOrder', {
  fields: { customerId: field.column(type.Int()), price: field.column(type.Float()) },
  relations: {
    customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
  },
}).sql({ view: 'price_of_order' });

const Advised = model('Advised', {
  fields: {
    int: field.column(type.Int()),
    bigInt: field.column(type.BigInt()),
    float: field.column(type.Float()),
    string: field.column(type.String()),
    boolean: field.column(type.Boolean()),
    decimal: field.column(type.Decimal()),
    fromMilliseconds: field.column(type.DateTime()),
    json: field.column(type.Json()),
  },
}).sql({ view: 'advised' });
const NumberInDecimalColumn = model('NumberInDecimalColumn', {
  fields: { asFloat: field.column(type.Float()), asDecimal: field.column(type.Decimal()) },
}).sql({ view: 'number_in_decimal_column' });
const totalFields = { total: field.column(type.Decimal()) };
const DecimalTotal = model('DecimalTotal', { fields: totalFields }).sql({ view: 'decimal_total' });
const FloatTotal = model('FloatTotal', { fields: { total: field.column(type.Float()) } }).sql({
  view: 'float_total',
});

const contractRequiring = (...without: readonly string[]) =>
  defineContract({
    requiredCapabilities: [...sqlite3_39, ...sqliteDriver].filter(
      (capability) => !without.includes(capability),
    ) as unknown as typeof sqlite3_39,
    models: {
      Customer: Customer.relations({
        totals: rel.hasOne(Totals, { by: 'customerId' }),
      }).sql({ table: 'customer' }),
      Order,
      Totals,
      PriceOfOrder,
      Advised,
      NumberInDecimalColumn,
      DecimalTotal,
      FloatTotal,
    },
  });
const contract = contractRequiring();
/** Without these capabilities, includes load with one query per relation. */
const perRelation = contractRequiring(
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
);

withTempDir(({ createTempDir }) => {
  let path: string;
  const connect = (used = contract) =>
    sqlite({ contract: used, path, verifyContractSignature: false });
  type Db = ReturnType<typeof connect>;

  async function using(used: typeof contract, run: (db: Db) => Promise<void>) {
    const db = connect(used);
    try {
      await run(db);
    } finally {
      await db.close();
    }
  }

  beforeAll(() => {
    path = join(createTempDir(), 'views.db');
    const db = new DatabaseSync(path);
    db.exec(`
      CREATE TABLE customer (id integer PRIMARY KEY, name text NOT NULL);
      CREATE TABLE "order" (id integer PRIMARY KEY, customerId integer NOT NULL, price real NOT NULL, paidAt text NOT NULL);
      INSERT INTO customer VALUES (1, 'Ada'), (2, 'Bob');
      INSERT INTO "order" VALUES
        (1, 1, 2.5, '2026-01-01T00:00:00.000Z'), (2, 1, 1, '2026-02-01T00:00:00.000Z'), (3, 9, 4, '2026-03-01T00:00:00.000Z');
      CREATE VIEW totals AS
        SELECT customerId, count(*) AS orders, sum(price) AS spent, max(paidAt) AS lastPaidAt FROM "order" GROUP BY customerId;
      CREATE TABLE stored (price text, milliseconds DATETIME, doc text);
      INSERT INTO stored VALUES ('12345678901234567.89', 1735689600000, '{"a":1}');
      CREATE VIEW advised AS SELECT
        cast(count(*) AS integer) AS int, cast(sum(9007199254740993) AS integer) AS bigInt,
        cast(sum(1.5) AS real) AS float, cast(max(name) AS text) AS string,
        cast(count(*) > 1 AS integer) AS boolean,
        (SELECT cast(coalesce(price, '0') AS text) FROM stored) AS decimal,
        (SELECT +milliseconds FROM stored) AS fromMilliseconds, (SELECT max(doc) FROM stored) AS json
        FROM customer WHERE id = 1;
      CREATE TABLE prisma7 (price DECIMAL);
      INSERT INTO prisma7 VALUES (12345678901234.56);
      CREATE VIEW number_in_decimal_column AS
        SELECT cast(price AS real) AS asFloat, cast(price AS text) AS asDecimal FROM prisma7;
      CREATE VIEW decimal_total AS SELECT sum(price) AS total FROM (SELECT '9.50' AS price UNION ALL SELECT '10.10');
      CREATE VIEW float_total AS SELECT cast(total AS real) AS total FROM decimal_total;
      CREATE VIEW price_of_order AS SELECT customerId, price FROM "order";
    `);
    db.close();
  });

  afterAll(() => undefined);

  const totalsOfAda = {
    customerId: 1,
    orders: 2n,
    spent: 3.5,
    lastPaidAt: new Date('2026-02-01T00:00:00.000Z'),
  };

  describe.each([
    ['one query', contract],
    ['one query per relation', perRelation],
  ] as const)('including across a view in %s', (_name, used) => {
    it('gives the row of the view, or null, and filters by it', async () => {
      await using(used, async (db) => {
        expect(
          await db.orm.Customer.include('totals')
            .orderBy((c) => c.id.asc())
            .all(),
        ).toEqual([
          { id: 1, name: 'Ada', totals: totalsOfAda },
          { id: 2, name: 'Bob', totals: null },
        ]);
        expect(
          await db.orm.Customer.select('id')
            .where((c) => c.totals.some((t) => t.orders.gt(1n)))
            .all(),
        ).toEqual([{ id: 1 }]);
      });
    });

    it('gives the row related to a view row, or null', async () => {
      await using(used, async (db) => {
        const rows = await db.orm.Totals.select('customerId')
          .include('customer')
          .orderBy((t) => t.customerId.asc())
          .all();
        expect(rows).toEqual([
          { customerId: 1, customer: { id: 1, name: 'Ada' } },
          { customerId: 9, customer: null },
        ]);
      });
    });
  });

  it('includes from a view without a unique key in one query, and refuses one per relation', async () => {
    const prices = (db: Db) =>
      db.orm.PriceOfOrder.select('price')
        .include('customer')
        .orderBy((p) => p.price.asc())
        .all();
    const ada = { id: 1, name: 'Ada' };
    await using(contract, async (db) => {
      expect(await prices(db)).toEqual([
        { price: 1, customer: ada },
        { price: 2.5, customer: ada },
        { price: 4, customer: null },
      ]);
    });
    await using(perRelation, async (db) => {
      await expect(prices(db)).rejects.toMatchObject({
        code: 'ORM.ROW_IDENTITY_MISSING',
        meta: { model: 'PriceOfOrder', view: 'price_of_order', include: 'customer' },
      });
    });
  });

  it('reads every value unchanged through the SQL that db verify advises', async () => {
    await using(contract, async (db) => {
      expect(await db.orm.Advised.all()).toEqual([
        {
          int: 1,
          bigInt: 9007199254740993n,
          float: 1.5,
          string: 'Ada',
          boolean: false,
          decimal: '12345678901234567.89',
          fromMilliseconds: new Date(1735689600000),
          json: { a: 1 },
        },
      ]);
    });
  });

  it('reads a number of a DECIMAL column as a Float, whose digits a cast to text would change', async () => {
    await using(contract, async (db) => {
      expect(await db.orm.NumberInDecimalColumn.all()).toEqual([
        { asFloat: 12345678901234.56, asDecimal: '12345678901234.561' },
      ]);
    });
  });

  it('reads the sum of a decimal column as a Float, and not as a Decimal', async () => {
    await using(contract, async (db) => {
      expect(await db.orm.FloatTotal.all()).toEqual([{ total: 19.6 }]);
      await expect(db.orm.DecimalTotal.all()).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
      });
    });
  });

  it('selects from a view in the SQL query builder', async () => {
    await using(contract, async (db) => {
      const plan = db.sql.totals
        .select('customerId', 'orders')
        .where((t, fns) => fns.eq(t.customerId, 1))
        .build();
      expect(await db.query(plan)).toEqual([{ customerId: 1, orders: 2n }]);
    });
  });

  it('refuses a write in the types, and at run time before anything is sent', async () => {
    await using(contract, async (db) => {
      const totals = db.orm.Totals as unknown as {
        create(data: unknown): Promise<unknown>;
      };
      await expect(totals.create({ ...totalsOfAda, customerId: 2 })).rejects.toThrow(
        'create() cannot write to model "Totals": it is read from the view "totals"',
      );
      // @ts-expect-error -- a view has no writes
      expect(() => db.orm.Totals.create(totalsOfAda)).toBeTypeOf('function');
    });
  });
});
