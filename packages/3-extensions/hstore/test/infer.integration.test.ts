/**
 * `contract infer` on a database a Prisma 7 project created: an hstore column with a GIN index, made by hand as Prisma 7's migrations write them. The inferred schema names the column's type `hstore.Hstore` and keeps the index's name, a contract with those lines plans nothing, and so does one that declared the column as raw SQL before.
 */

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { sql } from '@internal/sql-contract/sql-expression';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hstore } from '../src/exports/column-types';
import hstorePack from '../src/exports/pack';
import { controlClient } from './helpers/control';

const adoptedWith = (index: { readonly map: string } | { readonly name: string }) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { hstore: hstorePack },
      entities: [extension('hstore')],
    },
    ({ field, model, type }) => ({
      models: {
        Product: model('Product', {
          fields: {
            id: field.column(type.Int()).id(),
            name: field.column(type.String()),
            attributes: field.column(hstore()),
          },
        }).sql(({ cols, constraints }) => ({
          table: 'Product',
          indexes: [constraints.index([cols.attributes], { ...index, type: 'gin', options: {} })],
        })),
      },
    }),
  );

const declaredAsRaw = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { hstore: hstorePack },
    entities: [extension('hstore')],
  },
  ({ field, model, type }) => ({
    models: {
      Product: model('Product', {
        fields: {
          id: field.column(type.Int()).id(),
          name: field.column(type.String()),
          attributes: field.column(type.Raw(sql`hstore`)),
        },
      }).sql(({ cols, constraints }) => ({
        table: 'Product',
        indexes: [
          constraints.index([cols.attributes], {
            map: 'Product_attributes_idx',
            type: 'gin',
            options: {},
          }),
        ],
      })),
    },
  }),
);

describe('contract infer over an hstore column', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION hstore');
      await client.query(
        'CREATE TABLE "Product" ("id" integer PRIMARY KEY, "name" text NOT NULL, "attributes" hstore NOT NULL)',
      );
      await client.query(
        'CREATE INDEX "Product_attributes_idx" ON "Product" USING GIN ("attributes")',
      );
    });
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  async function operationsFor(contract: Parameters<typeof control.planUpdate>[0]) {
    const update = await control.planUpdate(contract);
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));
    return update.value.plan.operations.map((operation) => operation.id);
  }

  it('writes hstore.Hstore for the column and the GIN index under its own name', async () => {
    const psl = await control.inferredPsl();

    expect(psl).toContain('attributes hstore.Hstore');
    expect(psl).toContain('@@index([attributes], map: "Product_attributes_idx", type: "gin")');
  });

  it('adopts the table and the index as they are', async () => {
    expect(await operationsFor(adoptedWith({ map: 'Product_attributes_idx' }))).toEqual([]);
  });

  it('plans nothing for a column declared as raw SQL before', async () => {
    expect(await operationsFor(declaredAsRaw)).toEqual([]);
  });

  it('renames the index, without rebuilding it, when the contract names it with name:', async () => {
    expect(await operationsFor(adoptedWith({ name: 'product_attributes' }))).toEqual([
      'index.public.Product.Product_attributes_idx.rename',
    ]);
  });
});
