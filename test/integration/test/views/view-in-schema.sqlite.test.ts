/** A view declared in a Prisma schema for SQLite: it stores what the same view in TypeScript stores, and the commands and a client work with it. */
import { writeFileSync } from 'node:fs';
import type { Contract } from '@internal/contract/types';
import { createControlStack } from '@internal/framework-components/control';
import { contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import type { SqlStorage } from '@internal/sql-contract/types';
import { defineConfig } from '@internal/sqlite/config';
import { defineContract, sqlite3_39, sqliteDriver } from '@internal/sqlite/contract-builder';
import sqlite from '@internal/sqlite/runtime';
import { SqliteContractSerializer } from '@internal/target-sqlite/runtime';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { execute, fillSqliteView, sqliteViewProject } from './sqlite-view-project';
import { failureText } from './view-project';

const TOTALS = `
model Totals {
  customerId Int       @unique @map("customer_id")
  region     String
  orders     BigInt
  spent      Float?
  lastOrder  DateTime? @map("last_order")
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@unique([customerId, region])
  @@map("customer_totals")
  @@view
}

model Loose {
  key String

  @@map("loose")
  @@view
  @@control(observed)
}
`;
const schemaOf = (views: string, inCustomer: string) => `// use prisma-8

model Customer {
  id   Int    @id
  name String
${inCustomer}
  @@map("customer")
}

model Order {
  id         Int      @id
  customerId Int      @map("customer_id")
  price      Float
  createdAt  DateTime @map("created_at")

  @@map("order")
}
${views}`;
const WITH_VIEW = schemaOf(TOTALS, '  totals Totals?\n');

const inTypeScript = () =>
  defineContract(
    { requiredCapabilities: [...sqlite3_39, ...sqliteDriver] },
    ({ field, model, rel, type }) => {
      const Customer = model('Customer', {
        fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
      });
      const Order = model('Order', {
        fields: {
          id: field.column(type.Int()).id(),
          customerId: field.column(type.Int()).column('customer_id'),
          price: field.column(type.Float()),
          createdAt: field.column(type.DateTime()).column('created_at'),
        },
      }).sql({ table: 'order' });
      const Totals = model('Totals', {
        fields: {
          customerId: field.column(type.Int()).unique().column('customer_id'),
          region: field.column(type.String()),
          orders: field.column(type.BigInt()),
          spent: field.column(type.Float()).optional(),
          lastOrder: field.column(type.DateTime()).optional().column('last_order'),
        },
        relations: {
          customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
        },
      })
        .attributes(({ fields, constraints }) => ({
          uniques: [constraints.unique([fields.customerId, fields.region])],
        }))
        .sql({ view: 'customer_totals' });
      const Loose = model('Loose', { fields: { key: field.column(type.String()) } }).sql({
        view: 'loose',
        control: 'observed',
      });
      return {
        models: {
          Customer: Customer.relations({
            totals: rel.hasOne(Totals, { by: 'customerId', localFields: 'id' }),
          }).sql({ table: 'customer' }),
          Order,
          Totals,
          Loose,
        },
      };
    },
  );

const CREATE_VIEW = `CREATE VIEW customer_totals AS
  SELECT customer_id, 'north' AS region, cast(count(*) AS integer) AS orders,
    cast(sum(price) AS real) AS spent, max(created_at) AS last_order
  FROM "order" GROUP BY customer_id`;

withTempDir(({ createTempDir }) => {
  it('stores what the same view in TypeScript stores', async () => {
    const path = join(createTempDir(), 'contract.prisma');
    writeFileSync(path, WITH_VIEW);
    const config = defineConfig({
      contract: { path, requiredCapabilities: [...sqlite3_39, ...sqliteDriver] },
    });
    const loaded = await config.contract?.source.load(
      contractSourceContextFromControlStack(createControlStack(config), { resolvedInputs: [path] }),
    );
    if (loaded === undefined || !loaded.ok) throw new Error(JSON.stringify(loaded));

    const serialize = (contract: Contract<SqlStorage>) =>
      new SqliteContractSerializer().serializeContract(contract);
    expect(serialize(loaded.value as Contract<SqlStorage>)).toEqual(serialize(inTypeScript()));
  });

  it(
    'is created in a migration, survives a table change as db update advises, and is read by a client',
    async () => {
      const project = sqliteViewProject(createTempDir, 'schema');
      await project.emitSource(WITH_VIEW);
      const { migrationTs } = await project.plan('init');
      await project.editMigration(
        migrationTs,
        fillSqliteView('customer_totals', { create: CREATE_VIEW }),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
      execute(
        project.file,
        "INSERT INTO customer VALUES (1, 'Ada'), (2, 'Bob')",
        `INSERT INTO "order" (id, customer_id, price, created_at) VALUES (1, 1, 2.5, '2026-01-01T00:00:00.000Z')`,
      );

      const changed = (views: string, inCustomer: string) =>
        schemaOf(views, inCustomer).replace('price      Float', 'price      Float    @default(1)');
      await project.emitSource(changed(TOTALS, '  totals Totals?\n'));
      expect(failureText(await project.run('db', 'update'))).toContain(
        'take the view out of the contract source',
      );
      await project.emitSource(changed('', ''));
      execute(project.file, 'DROP VIEW customer_totals');
      await project.succeed('db', 'update');
      execute(project.file, CREATE_VIEW);
      await project.emitSource(changed(TOTALS, '  totals Totals?\n'));
      await project.succeed('db', 'update');
      await project.succeed('db', 'verify');

      const db = sqlite({
        contract: inTypeScript(),
        path: project.file,
        verifyContractSignature: false,
      });
      try {
        expect(
          await db.orm.Customer.include('totals')
            .orderBy((customer) => customer.id.asc())
            .all(),
        ).toEqual([
          {
            id: 1,
            name: 'Ada',
            totals: {
              customerId: 1,
              region: 'north',
              orders: 1n,
              spent: 2.5,
              lastOrder: new Date('2026-01-01T00:00:00.000Z'),
            },
          },
          { id: 2, name: 'Bob', totals: null },
        ]);
      } finally {
        await db.close();
      }
    },
    timeouts.spinUpPpgDev,
  );
});
