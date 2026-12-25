/** Follows docs/reference/database-views.md through the CLI, with a view declared by `.sql({ view })`: declare it, create it in a migration, read it, change its SQL, change its columns, and remove it. */
import { readFileSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { execute, fillView, stateOf, textOf, viewProject } from './view-project';

const TOTALS = `
    const Totals = model('CustomerTotals', {
      fields: {
        customerId: field.column(type.Int()).unique().column('customer_id'),
        orders: field.column(type.BigInt()),
      },
      relations: {
        customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
      },
    }).sql({ view: 'customer_totals' });`;

const source = (view: string, models: string) => `
import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, rel, type }) => {
    const Customer = model('Customer', {
      fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
    }).sql({ table: 'customer' });
    const Order = model('Order', {
      fields: {
        id: field.column(type.Int()).id(),
        customerId: field.column(type.Int()).column('customer_id'),
        price: field.column(type.Decimal()),
      },
    }).sql({ table: 'order' });${view}
    return { models: { Customer, Order${models} } };
  },
);
`;

const rowsOf = (connectionString: string) =>
  withClient(connectionString, async (client) => {
    const { rows } = await client.query('SELECT * FROM customer_totals ORDER BY customer_id');
    return rows;
  });

withTempDir(({ createTempDir }) => {
  it(
    'a view declared in TypeScript is created, changed and removed as the docs say',
    () =>
      withDevDatabase(async ({ connectionString }) => {
        const project = viewProject(createTempDir, connectionString);
        const select = 'SELECT customer_id, count(*) AS orders FROM "order"';

        await project.emitSource(source(TOTALS, ', CustomerTotals: Totals'));
        const first = await project.plan('customer_totals');
        await project.editMigration(
          first.migrationTs,
          fillView(
            'customer_totals',
            `CREATE OR REPLACE VIEW "public"."customer_totals" AS ${select} GROUP BY customer_id`,
          ),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
        await execute(
          connectionString,
          `INSERT INTO customer (id, name) VALUES (1, 'Ada')`,
          `INSERT INTO "order" (id, customer_id, price) VALUES (1, 1, 10), (2, 1, 0)`,
        );
        expect(await rowsOf(connectionString)).toEqual([{ customer_id: 1, orders: '2' }]);

        const sqlOnly = await project.newMigration('paid_orders_only', first.directory);
        await project.editMigration(sqlOnly, (text) =>
          text
            .replace(
              /export default class M/,
              'const db = postgres({ contract: contractFromJson<End>(endContract) });\n\nexport default class M',
            )
            .replace(
              'import type',
              `import postgres from '@internal/postgres/runtime';\nimport { contractFromJson } from '@internal/postgres/static';\nimport type`,
            )
            .replace(
              /return \[\s*\];/,
              `return [
      this.dataTransform(this.endContract, 'paid-orders-only', {
        invariantId: 'paid-orders-only',
        run: [
          () => db.raw.sql\`DROP VIEW "public"."customer_totals"\`.affectedCount().build(),
          () =>
            db.raw.sql\`CREATE VIEW "public"."customer_totals" AS ${select} WHERE price > 0 GROUP BY customer_id\`
              .affectedCount()
              .build(),
        ],
      }),
    ];`,
            ),
        );
        await project.succeed('migration', 'ref', 'set', 'production', first.directory);
        await project.succeed(
          'migration',
          'ref',
          'invariant',
          'add',
          'production',
          'paid-orders-only',
        );
        await project.succeed('db', 'migrate', '--to', 'production');
        expect(await rowsOf(connectionString)).toEqual([{ customer_id: 1, orders: '1' }]);
        await project.succeed('db', 'verify');

        await project.emitSource(
          source(
            TOTALS.replace(
              '        orders: field.column(type.BigInt()),',
              '        orders: field.column(type.BigInt()),\n        spent: field.column(type.Decimal()).optional(),',
            ),
            ', CustomerTotals: Totals',
          ),
        );
        const changed = await project.plan('add_spent');
        expect(readFileSync(changed.migrationTs, 'utf-8')).toContain(
          'DROP VIEW "public"."customer_totals";',
        );
        await project.editMigration(
          changed.migrationTs,
          fillView(
            'customer_totals',
            `DROP VIEW "public"."customer_totals"; CREATE VIEW "public"."customer_totals" AS SELECT customer_id, count(*) AS orders, sum(price) AS spent FROM "order" GROUP BY customer_id`,
          ),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
        expect(await rowsOf(connectionString)).toEqual([
          { customer_id: 1, orders: '2', spent: '10' },
        ]);

        await project.emitSource(source('', ''));
        const removed = await project.plan('remove_totals');
        expect(textOf(removed.planned)).toContain('customer_totals');
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
        expect((await stateOf(connectionString)).relations).toMatchObject({ customer_totals: 'v' });
      }),
    timeouts.spinUpPpgDev,
  );
});
