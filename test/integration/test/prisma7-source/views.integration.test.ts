/**
 * The schema of https://github.com/prisma/orm/issues/31367, with a plain and a materialized view, against the database that Prisma 7.10.1 and its user's SQL built: the contract verifies strictly, and both views are read from both sides of their relations.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgresFacade from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  runSchemaVerify,
  timeouts,
  useDevDatabase,
  withClient,
} from '../family.schema-verify.helpers';
import type { Contract } from '../fixtures/prisma7-source/views/generated/contract';
import contractJson from '../fixtures/prisma7-source/views/generated/contract.json' with {
  type: 'json',
};
import { loadPrisma7Schema } from './load-prisma7-schema';

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '../fixtures/prisma7-source/views',
);

function connect(url: string) {
  return postgresFacade({
    contract: contractFromJson<Contract>(contractJson),
    url,
    verifyContractSignature: false,
  });
}

describe('a Prisma 7 schema with views', () => {
  const { getConnectionString } = useDevDatabase();
  let db: ReturnType<typeof connect>;

  beforeAll(async () => {
    await withClient(getConnectionString(), async (client) => {
      await client.query(readFileSync(join(fixtureDir, 'migration.sql'), 'utf8'));
      await client.query(`
        INSERT INTO "Stock" VALUES ('a', 'Apples'), ('b', 'Beans'), ('c', 'Corn');
        INSERT INTO "Movement" VALUES
          (1, 'a', 'north', 5), (2, 'a', 'north', 2), (3, 'a', 'south', 1), (4, 'b', 'north', 4);
        REFRESH MATERIALIZED VIEW "stock_total";
      `);
    });
    db = connect(getConnectionString());
  }, timeouts.spinUpPpgDev);

  afterAll(() => db.close());

  it('verifies strictly with no findings', async () => {
    const contract = await loadPrisma7Schema(join(fixtureDir, 'schema.prisma'));
    const strict = await runSchemaVerify(getConnectionString(), contract, { strict: true });
    expect(strict).toMatchObject({ ok: true, schema: { issues: [] } });
  });

  it('includes both views from their table, with null or no rows where the view has none', async () => {
    const stocks = await db.orm.public.Stock.select('id')
      .include('metadata', (metadata) => metadata.select('delivered'))
      .include('totals', (totals) =>
        totals.select('place', 'quantity').orderBy((total) => total.place.asc()),
      )
      .orderBy((stock) => stock.id.asc())
      .all();
    expect(stocks).toEqual([
      {
        id: 'a',
        metadata: { delivered: true },
        totals: [
          { place: 'north', quantity: 7n },
          { place: 'south', quantity: 1n },
        ],
      },
      { id: 'b', metadata: { delivered: false }, totals: [{ place: 'north', quantity: 4n }] },
      { id: 'c', metadata: null, totals: [] },
    ]);
  });

  it('includes the table from both views, and one view through a table that refers to it', async () => {
    const metadata = await db.orm.public.StockMetadata.select('stockId')
      .include('stock', (stock) => stock.select('name'))
      .include('movements', (movements) =>
        movements.select('id').orderBy((movement) => movement.id.asc()),
      )
      .orderBy((row) => row.stockId.asc())
      .all();
    const totals = await db.orm.public.StockTotal.select('place')
      .include('stock', (stock) =>
        stock.select('name').include('metadata', (row) => row.select('delivered')),
      )
      .where({ stockId: 'b' })
      .all();
    expect({ metadata, totals }).toEqual({
      metadata: [
        { stockId: 'a', stock: { name: 'Apples' }, movements: [{ id: 1 }, { id: 2 }, { id: 3 }] },
        { stockId: 'b', stock: { name: 'Beans' }, movements: [{ id: 4 }] },
      ],
      totals: [{ place: 'north', stock: { name: 'Beans', metadata: { delivered: false } } }],
    });
  });

  it('filters through the relations to both views, and back', async () => {
    const { Stock, StockTotal } = db.orm.public;
    const names = (rows: readonly { readonly name: string }[]) => rows.map(({ name }) => name);
    const delivered = await Stock.select('name')
      .where((stock) => stock.metadata.some((metadata) => metadata.delivered.eq(true)))
      .all();
    const without = await Stock.select('name')
      .where((stock) => stock.metadata.none())
      .all();
    const south = await Stock.select('name')
      .where((stock) => stock.totals.some((total) => total.place.eq('south')))
      .all();
    const ofBeans = await StockTotal.select('place', 'quantity')
      .where((total) => total.stock.some((stock) => stock.name.eq('Beans')))
      .all();
    expect({
      delivered: names(delivered),
      without: names(without),
      south: names(south),
      ofBeans,
    }).toEqual({
      delivered: ['Apples'],
      without: ['Corn'],
      south: ['Apples'],
      ofBeans: [{ place: 'north', quantity: 4n }],
    });
  });
});
