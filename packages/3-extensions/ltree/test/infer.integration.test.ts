/**
 * `contract infer` on a database a Prisma 7 project created: an ltree column with a GiST index, made by hand as Prisma 7's migrations write them. The inferred schema names the column's type `ltree.Ltree` and keeps the index's name, and a contract with those lines plans nothing.
 */

import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ltree } from '../src/exports/column-types';
import ltreePack from '../src/exports/pack';
import { controlClient } from './helpers/control';

const adoptedWith = (index: { readonly map: string } | { readonly name: string }) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { ltree: ltreePack },
      entities: [extension('ltree')],
    },
    ({ field, model, type }) => ({
      models: {
        Category: model('Category', {
          fields: {
            id: field.column(type.Int()).id(),
            name: field.column(type.String()),
            path: field.column(ltree()),
          },
        }).sql(({ cols, constraints }) => ({
          table: 'Category',
          indexes: [constraints.index([cols.path], { ...index, type: 'gist', options: {} })],
        })),
      },
    }),
  );

describe('contract infer over an ltree column', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let control: Awaited<ReturnType<typeof controlClient>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    await withClient(database.connectionString, async (client) => {
      await client.query('CREATE EXTENSION ltree');
      await client.query(
        'CREATE TABLE "Category" ("id" integer PRIMARY KEY, "name" text NOT NULL, "path" ltree NOT NULL)',
      );
      await client.query('CREATE INDEX "Category_path_idx" ON "Category" USING GIST ("path")');
    });
    control = await controlClient(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    await control?.close();
    await database?.close();
  }, timeouts.spinUpPpgDev);

  it('writes ltree.Ltree for the column and the GiST index under its own name', async () => {
    const psl = await control.inferredPsl();

    expect(psl).toContain('path ltree.Ltree');
    expect(psl).toContain('@@index([path], map: "Category_path_idx", type: "gist")');
  });

  it('adopts the table and the index as they are', async () => {
    const update = await control.planUpdate(adoptedWith({ map: 'Category_path_idx' }));
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations).toEqual([]);
  });

  it('renames the index, without rebuilding it, when the contract names it with name:', async () => {
    const update = await control.planUpdate(adoptedWith({ name: 'category_path' }));
    if (!update.ok) expect.unreachable(JSON.stringify(update.failure, null, 2));

    expect(update.value.plan.operations.map((operation) => operation.id)).toEqual([
      'index.public.Category.Category_path_idx.rename',
    ]);
  });
});
