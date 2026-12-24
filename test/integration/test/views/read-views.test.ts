/**
 * Reads a plain and a materialized view through the ORM client and the SQL query builder, with the schema of https://github.com/prisma/orm/issues/31367. The views are created with SQL, as a user's migration does.
 */
import type { Contract as AnyContract } from '@internal/contract/types';
import pgvector from '@internal/extension-pgvector/runtime';
import postgres from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import type { SqlStorage } from '@internal/sql-contract/types';
import { all, type Collection, type CollectionTypeState } from '@internal/sql-orm-client';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/stock/generated/contract';
import contractJson from './fixtures/stock/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

/** The capabilities whose absence makes includes load with one query per relation, as on MySQL. */
const oneQueryIncludes = [
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
];
const perRelation: Contract = {
  ...contract,
  requiredCapabilities: contract.requiredCapabilities.filter(
    (key) => !oneQueryIncludes.includes(key),
  ) as unknown as Contract['requiredCapabilities'],
};

const createSchema = `
  create extension if not exists vector;
  create schema archive;
  create table stock (id text primary key, name text not null);
  create table movement (id int primary key, stock_id text not null, place text not null, quantity int not null);
  create table archive.place (id int primary key, note text not null);
  create view place as select distinct place as name from movement;
  insert into stock values ('a', 'Apples'), ('b', 'Beans'), ('c', 'Corn');
  insert into movement values
    (1, 'a', 'north', 5), (2, 'a', 'north', 2), (3, 'a', 'south', 1), (4, 'b', 'north', 4), (5, 'gone', 'south', 9);
  create view stock_metadata as
    select stock_id, sum(quantity) > 4 as delivered,
      case when stock_id = 'a' then '[1,0,0]'::vector(3) when stock_id = 'b' then '[0,1,0]'::vector(3) end as embedding
    from movement group by stock_id;
  create materialized view stock_total as
    select stock_id, place, sum(quantity) as quantity, avg(quantity)::numeric(10, 1) as average
    from movement group by stock_id, place;
`;

let database: DevDatabase;

function connect(used: Contract = contract) {
  return postgres({
    contract: used,
    url: database.connectionString,
    extensions: [pgvector],
    verifyContractSignature: false,
  });
}
type Db = ReturnType<typeof connect>;

async function using(used: Contract, run: (db: Db) => Promise<void>) {
  const db = connect(used);
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

beforeAll(async () => {
  database = await createDevDatabase();
  const client = new Client({ connectionString: database.connectionString });
  await client.connect();
  await client.query(createSchema);
  await client.end();
}, timeouts.spinUpPpgDev);

afterAll(() => database?.close(), timeouts.spinUpPpgDev);

const metadataOf = {
  a: { stockId: 'a', delivered: true },
  b: { stockId: 'b', delivered: false },
  gone: { stockId: 'gone', delivered: true },
};
const totalsOfA = [
  { place: 'north', quantity: 7n },
  { place: 'south', quantity: 1n },
];

describe.each([
  ['one query', contract],
  ['one query per relation', perRelation],
] as const)('including across a view in %s', (_name, used) => {
  it('gives the row of a plain view, or null, on a model stored in a table', async () => {
    await using(used, async (db) => {
      const stocks = await db.orm.public.Stock.select('id')
        .include('metadata', (metadata) => metadata.select('stockId', 'delivered'))
        .orderBy((stock) => stock.id.asc())
        .all();
      expect(stocks).toEqual([
        { id: 'a', metadata: metadataOf.a },
        { id: 'b', metadata: metadataOf.b },
        { id: 'c', metadata: null },
      ]);
    });
  });

  it('gives the rows of a materialized view, filtered, ordered and counted', async () => {
    await using(used, async (db) => {
      const stocks = await db.orm.public.Stock.select('id')
        .include('totals', (totals) =>
          totals.combine({
            all: totals.select('place', 'quantity').orderBy((total) => total.place.asc()),
            north: totals.where({ place: 'north' }).count(),
          }),
        )
        .where({ id: 'a' })
        .all();
      expect(stocks).toEqual([{ id: 'a', totals: { all: totalsOfA, north: 1 } }]);
    });
  });

  it('gives the related table row of each view row, and null when it is missing', async () => {
    await using(used, async (db) => {
      const metadata = await db.orm.public.StockMetadata.select('stockId', 'delivered')
        .include('stock')
        .orderBy((row) => row.stockId.asc())
        .all();
      expect(metadata).toEqual([
        { ...metadataOf.a, stock: { id: 'a', name: 'Apples' } },
        { ...metadataOf.b, stock: { id: 'b', name: 'Beans' } },
        { ...metadataOf.gone, stock: null },
      ]);
    });
  });

  it('gives a view row related to a view row, through a table', async () => {
    await using(used, async (db) => {
      const stock = await db.orm.public.Stock.select('id')
        .include('movements', (movements) =>
          movements
            .select('id')
            .include('metadata', (metadata) => metadata.select('delivered'))
            .orderBy((movement) => movement.id.asc())
            .limit(2),
        )
        .first({ id: 'a' });
      expect(stock).toEqual({
        id: 'a',
        movements: [
          { id: 1, metadata: { delivered: true } },
          { id: 2, metadata: { delivered: true } },
        ],
      });
    });
  });
});

describe('including relations of a view that states no unique key', () => {
  const totals = (db: Db) =>
    db.orm.public.StockTotal.select('stockId', 'place')
      .include('stock')
      .orderBy([(total) => total.stockId.asc(), (total) => total.place.asc()])
      .all();

  it('works in one query', async () => {
    await using(contract, async (db) => {
      expect(await totals(db)).toEqual([
        { stockId: 'a', place: 'north', stock: { id: 'a', name: 'Apples' } },
        { stockId: 'a', place: 'south', stock: { id: 'a', name: 'Apples' } },
        { stockId: 'b', place: 'north', stock: { id: 'b', name: 'Beans' } },
        { stockId: 'gone', place: 'south', stock: null },
      ]);
    });
  });

  it('is refused, naming the view, where includes load with one query per relation', async () => {
    await using(perRelation, async (db) => {
      await expect(totals(db)).rejects.toMatchObject({
        code: 'ORM.ROW_IDENTITY_MISSING',
        message:
          'Cannot load include "stock" of model "StockTotal": view "stock_total" states no unique key whose fields are all required, to match the included rows to their parent rows by.',
        fix: "State a unique key on the view's model whose fields are all required, or query the related model separately.",
        meta: { model: 'StockTotal', view: 'stock_total', include: 'stock' },
      });
    });
  });
});

describe('querying a view', () => {
  it('filters a table through a view, and a view through a table', async () => {
    await using(contract, async (db) => {
      const { Stock, StockMetadata } = db.orm.public;
      expect(await Stock.where((stock) => stock.metadata.some({ delivered: true })).all()).toEqual([
        { id: 'a', name: 'Apples' },
      ]);
      expect(await Stock.where((stock) => stock.metadata.none()).all()).toEqual([
        { id: 'c', name: 'Corn' },
      ]);
      expect(
        await Stock.where((stock) => stock.totals.some((total) => total.quantity.gt(6n))).all(),
      ).toEqual([{ id: 'a', name: 'Apples' }]);
      expect(
        await StockMetadata.select('stockId')
          .where((row) => row.stock.some((stock) => stock.name.eq('Beans')))
          .all(),
      ).toEqual([{ stockId: 'b' }]);
    });
  });

  it('finds, orders, pages, removes duplicates, groups and aggregates', async () => {
    await using(contract, async (db) => {
      const { StockMetadata, StockTotal } = db.orm.public;
      expect(await StockMetadata.whereUnique({ stockId: 'a' }).select('delivered').first()).toEqual(
        { delivered: true },
      );
      expect(
        await StockTotal.orderBy((total) => total.quantity.desc())
          .limit(1)
          .offset(1)
          .all(),
      ).toEqual([{ stockId: 'a', place: 'north', quantity: 7n, average: expect.anything() }]);
      expect(await StockTotal.select('place').distinct('place').all()).toHaveLength(2);
      expect(
        await StockTotal.aggregate((aggregate) => ({
          rows: aggregate.count(),
          largest: aggregate.max('quantity'),
        })),
      ).toEqual({ rows: 4, largest: 9n });
      const groups = await StockTotal.groupBy('stockId').aggregate((aggregate) => ({
        rows: aggregate.count(),
      }));
      expect(groups.find(({ stockId }) => stockId === 'a')).toEqual({ stockId: 'a', rows: 2 });
    });
  });

  it('keeps apart a view and a table of two namespaces that share a name', async () => {
    await using(contract, async (db) => {
      await db.orm.archive.Place.create({ id: 1, note: 'closed' });
      expect(await db.orm.archive.Place.all()).toEqual([{ id: 1, note: 'closed' }]);
      expect(await db.orm.public.Place.orderBy((place) => place.name.asc()).all()).toEqual([
        { name: 'north' },
        { name: 'south' },
      ]);
    });
  });

  it('searches the vectors of a view with the method pgvector contributes', async () => {
    await using(contract, async (db) => {
      const nearest = await db.orm.public.StockMetadata.using
        .embedding_nearest([0, 1, 0.1], { maxDistance: 2 })
        .select('stockId')
        .all();
      expect(nearest).toEqual([{ stockId: 'b' }, { stockId: 'a' }]);
    });
  });

  it('selects from a view, joined to a table, in the SQL query builder', async () => {
    await using(contract, async (db) => {
      const { stock, stock_total } = db.sql.public;
      const plan = stock_total
        .as('total')
        .innerJoin(stock, (f, fns) => fns.eq(f.total.stock_id, f.stock.id))
        .select('name', 'quantity')
        .where((f, fns) => fns.eq(f.total.place, 'north'))
        .orderBy('name')
        .build();
      expect(await db.query(plan)).toEqual([
        { name: 'Apples', quantity: 7n },
        { name: 'Beans', quantity: 4n },
      ]);
    });
  });
});

/** The write methods as a helper calls them that is generic over the model, so the types can't tell that the model is read from a view. */
function writesOf<Model extends string>(
  collection: Collection<Contract, Model, unknown, CollectionTypeState>,
) {
  const rows = collection.where(all());
  const row = {} as never;
  return {
    create: () => collection.create(row),
    createAll: () => collection.createAll([row]),
    createAndCount: () => collection.createAndCount([row]),
    upsert: () => collection.upsert({ create: row, update: row }),
    updateFirst: () => rows.updateFirst(row),
    updateAll: () => rows.updateAll(row),
    updateAndCount: () => rows.updateAndCount(row),
    deleteFirst: () => rows.deleteFirst(),
    deleteAll: () => rows.deleteAll(),
    deleteAndCount: () => rows.deleteAndCount(),
  };
}

describe('a write that gets past the types', () => {
  interface Writer {
    [method: string]: (...args: unknown[]) => unknown;
  }

  const view = { view: 'stock_metadata', reason: 'view' };

  /** A client whose database can't be reached, so a write that is sent fails to connect. */
  const unreachable = () =>
    postgres({
      contract,
      url: 'postgres://nobody@127.0.0.1:1/none',
      extensions: [pgvector],
      verifyContractSignature: false,
    });

  const methods = Object.keys(writesOf(unreachable().orm.public.Stock)) as (keyof ReturnType<
    typeof writesOf
  >)[];

  it('covers every write method', () => {
    expect(methods).toHaveLength(10);
  });

  it.each(methods)(
    'is refused by %s() before anything is sent, naming the view',
    async (method) => {
      const writes = writesOf(unreachable().orm.public.StockMetadata);
      await expect(async () => writes[method]()).rejects.toMatchObject({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message: `${method}() cannot write to model "StockMetadata": it is read from the view "stock_metadata"`,
        meta: { method, model: 'StockMetadata', ...view },
      });
    },
  );

  it('would reach the database on a model stored in a table', async () => {
    const writes = writesOf(unreachable().orm.public.Stock);
    await expect(async () => writes.deleteAll()).rejects.not.toMatchObject({
      code: 'ORM.OPERATION_UNSUPPORTED',
    });
  });

  it.each([
    ['insert', [[{ stock_id: 'x' }]]],
    ['update', [{ stock_id: 'x' }]],
    ['delete', []],
  ])('is refused by %s() of the SQL query builder, naming the view', async (method, args) => {
    await using(contract, async (db) => {
      const builder = db.sql.public.stock_metadata.as('m') as unknown as Writer;
      expect(() => builder[method]?.(...args)).toThrow(
        expect.objectContaining({
          code: 'ORM.OPERATION_UNSUPPORTED',
          message: `${method}() cannot write to "stock_metadata": it is a view`,
          meta: { method, namespaceId: 'public', ...view },
        }),
      );
    });
  });

  describe('nested in a write to a table', () => {
    interface Tables {
      readonly Stock: {
        create(data: unknown): Promise<unknown>;
        where(filter: unknown): { updateFirst(data: unknown): Promise<unknown> };
      };
      readonly Movement: { create(data: unknown): Promise<unknown> };
    }
    const tablesOf = (orm: Db['orm']) => orm.public as unknown as Tables;
    const nothing = () => [];

    const refused = (model: string, fix: string) => ({
      code: 'ORM.OPERATION_UNSUPPORTED',
      message: `Relation "metadata" on model "${model}" takes no nested write: model "StockMetadata" is read from the view "stock_metadata"`,
      fix,
      meta: { model, relation: 'metadata', relatedModel: 'StockMetadata', ...view },
    });
    const fromStock = refused(
      'Stock',
      'Leave "metadata" out of the data, and write to the models whose tables the view reads.',
    );
    const fromMovement = refused(
      'Movement',
      'Leave "metadata" out of the data, and set "stockId" instead.',
    );
    const stock = { id: 'z', name: 'Zucchini' };
    const movement = { id: 9, stockId: 'z', place: 'north', quantity: 1 };

    it.each([
      ['create()', fromStock, ({ Stock }: Tables) => Stock.create({ ...stock, metadata: nothing })],
      [
        'updateFirst()',
        fromStock,
        ({ Stock }: Tables) => Stock.where({ id: 'a' }).updateFirst({ metadata: nothing }),
      ],
      [
        'create() of a row that holds the fields of the relation',
        fromMovement,
        ({ Movement }: Tables) => Movement.create({ ...movement, metadata: nothing }),
      ],
      [
        'a create one level down',
        fromMovement,
        ({ Stock }: Tables) =>
          Stock.create({
            ...stock,
            movements: (movements: { create(rows: unknown[]): unknown }) =>
              movements.create([{ ...movement, metadata: nothing }]),
          }),
      ],
    ])('is refused in %s before anything is sent', async (_name, error, write) => {
      await expect(write(tablesOf(unreachable().orm))).rejects.toMatchObject(error);
    });

    it('is refused inside a transaction, which goes on', async () => {
      await using(contract, async (db) => {
        const names = await db.transaction(async (tx) => {
          const { Stock } = tablesOf(tx.orm as unknown as Db['orm']);
          await expect(Stock.create({ ...stock, metadata: nothing })).rejects.toMatchObject(
            fromStock,
          );
          await expect(async () =>
            writesOf(tx.orm.public.StockMetadata).deleteAll(),
          ).rejects.toMatchObject({ code: 'ORM.OPERATION_UNSUPPORTED' });
          return tx.orm.public.Stock.select('name').where({ id: 'a' }).all();
        });
        expect(names).toEqual([{ name: 'Apples' }]);
      });
    });
  });
});

describe('starting a client', () => {
  it("checks the codecs of a view's columns", () => {
    const withoutVector = connectWithout();
    expect(withoutVector).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
        message: expect.stringContaining("'stock_metadata.embedding'"),
      }),
    );
  });
});

/** A client without the extension that owns `pg/vector@1`, on a contract that doesn't say it needs the extension. Only the view has a column of that codec. */
function connectWithout() {
  const unlisted: AnyContract<SqlStorage> = { ...contract, extensions: {} };
  return () => postgres({ contract: unlisted, url: database.connectionString }).orm;
}
