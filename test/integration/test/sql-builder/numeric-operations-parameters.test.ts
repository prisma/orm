import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { timeouts, withPushedContractRuntime } from '../sql-orm-client/integration-helpers';

const Item = model('Item', {
  fields: {
    id: field.column({ codecId: 'pg/int4@1' }).id(),
    views: field.column({ codecId: 'pg/int4@1' }),
  },
}).sql({ table: 'item' });

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: { Item },
});

async function withItems(
  fn: (db: ReturnType<typeof postgres<typeof contract>>) => Promise<void>,
): Promise<void> {
  await withPushedContractRuntime(contract, async (_runtime, connectionString) => {
    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query('insert into item (id, views) values (1, 10), (2, 7)');
    } finally {
      await client.end();
    }
    const db = postgres({ contract, url: connectionString, verifyContractSignature: false });
    try {
      await fn(db);
    } finally {
      await db.close();
    }
  });
}

const int4 = { codecId: 'pg/int4@1' } as const;

describe('Postgres arithmetic with no column operand', () => {
  it(
    'computes a prepared parameter and a plain value, two prepared parameters, and a filter on them',
    async () => {
      await withItems(async (db) => {
        const runtime = await db.connect();
        const withValue = await db.prepare({ a: int4 }, (p) =>
          db.sql.public.item
            .select('next', (_f, fns) => fns.add(p.a, 1))
            .where((f, fns) => fns.eq(f.id, 1))
            .build(),
        );
        const withParameters = await db.prepare({ a: int4, b: int4 }, (p) =>
          db.sql.public.item
            .select('product', (_f, fns) => fns.multiply(p.a, p.b))
            .where((f, fns) => fns.eq(f.id, 1))
            .build(),
        );
        const filtered = await db.prepare({ a: int4 }, (p) =>
          db.sql.public.item
            .select('id')
            .where((f, fns) => fns.gt(f.views, fns.subtract(p.a, 1)))
            .orderBy('id')
            .build(),
        );

        expect({
          withValue: await withValue.query(runtime, { a: 41 }),
          withParameters: await withParameters.query(runtime, { a: 6, b: 7 }),
          filtered: await filtered.query(runtime, { a: 9 }),
        }).toEqual({
          withValue: [{ next: 42 }],
          withParameters: [{ product: 42 }],
          filtered: [{ id: 1 }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});

const Ledger = model('Ledger', {
  fields: {
    id: field.column({ codecId: 'pg/int4@1' }).id(),
    units: field.column({ codecId: 'pg/unboundedint@1' }),
  },
}).sql({ table: 'ledger' });

const ledgerContract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: { Ledger },
});

describe('Postgres divide on an unbounded integer', () => {
  it(
    'reads the quotient as a numeric, and an unbounded integer column does not take it',
    async () => {
      await withPushedContractRuntime(ledgerContract, async (_runtime, connectionString) => {
        const client = new Client({ connectionString });
        await client.connect();
        try {
          await client.query('insert into ledger (id, units) values (1, 10)');
        } finally {
          await client.end();
        }
        const db = postgres({
          contract: ledgerContract,
          url: connectionString,
          verifyContractSignature: false,
        });
        try {
          const rows = await db.query(
            db.sql.public.ledger.select('share', (f, fns) => fns.divide(f.units, 4n)).build(),
          );
          expect(rows).toEqual([{ share: '2.5000000000000000' }]);
          // @ts-expect-error divide returns a numeric, which an unbounded integer column does not take
          db.sql.public.ledger.update((f, fns) => ({ units: fns.divide(f.units, 4n) }));
        } finally {
          await db.close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );
});
