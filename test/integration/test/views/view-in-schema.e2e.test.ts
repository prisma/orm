/** Follows docs/reference/database-views.md through the CLI, with a view declared in a Prisma schema: from an empty database to a signed one, and a database that has the view already. */
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { execute, failureText, fillView, stateOf, textOf, viewProject } from './view-project';

const schema = (orders: string) => `// use prisma-8

model Customer {
  id     Int             @id
  name   String
  totals CustomerTotals?

  @@map("customer")
}

model Order {
  id         Int      @id
  customerId Int      @map("customer_id")
  price      Decimal?

  @@map("order")
}

model CustomerTotals {
  customerId Int       @unique @map("customer_id")
  orders     ${orders}
  spent      Decimal?
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
  @@view
}
`;

const SELECT =
  'SELECT customer_id, count(*) AS orders, sum(price) AS spent FROM "public"."order" GROUP BY customer_id';

withTempDir(({ createTempDir }) => {
  it(
    'a view declared in a Prisma schema is created by a migration, and printed again',
    () =>
      withDevDatabase(async ({ connectionString }) => {
        const project = viewProject(createTempDir, connectionString, 'schema');
        await project.emitSource(schema('BigInt'));
        const planned = await project.plan('customer_totals');
        await project.editMigration(
          planned.migrationTs,
          fillView(
            'customer_totals',
            `CREATE OR REPLACE VIEW "public"."customer_totals" AS ${SELECT}`,
          ),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
        expect(await stateOf(connectionString)).toMatchObject({
          relations: { customer_totals: 'v' },
          signed: true,
        });
        expect(textOf(await project.succeed('contract', 'print'))).toContain(
          '@@view @@map("customer_totals")',
        );
      }),
    timeouts.spinUpPpgDev,
  );

  it(
    'a database that has the view is signed once the schema states its types',
    () =>
      withDevDatabase(async ({ connectionString }) => {
        await execute(
          connectionString,
          'CREATE TABLE customer (id int PRIMARY KEY, name text NOT NULL)',
          'CREATE TABLE "order" (id int PRIMARY KEY, customer_id int NOT NULL, price numeric)',
          `CREATE MATERIALIZED VIEW customer_totals AS ${SELECT}`,
        );
        const project = viewProject(createTempDir, connectionString, 'schema');
        await project.emitSource(schema('Int'));
        expect(failureText(await project.run('db', 'sign'))).toContain('BigInt');
        await project.emitSource(schema('BigInt'));
        await project.succeed('db', 'sign');
        expect((await stateOf(connectionString)).signed).toBe(true);
      }),
    timeouts.spinUpPpgDev,
  );
});
