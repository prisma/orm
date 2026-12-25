/** Follows "On SQLite" in docs/reference/database-views.md through the CLI: create a view in a migration, change only its SQL, and remove it. */
import { timeouts } from '@repo/test-utils';
import { expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  execute,
  fillSqliteView,
  rowsOf,
  type SqliteSpec,
  sqliteViewProject,
  stateOf,
} from './sqlite-view-project';
import { textOf, withSteps } from './view-project';

const tables = { orders: { customer: 'Int', price: 'Float' } } as const;
const spec: SqliteSpec = {
  tables,
  views: { totals: { customer: 'Int', count: 'BigInt', spent: 'Float' } },
};
const SELECT = 'SELECT customer, count(*) AS count, sum(price) AS spent FROM orders';

const migrationWith = (operation: string) => (source: string) =>
  source
    .replace('import type', `import { rawSql } from '@internal/sqlite/migration';\nimport type`)
    .replace(/return \[\s*\];/, `return [\n${operation}\n];`);

withTempDir(({ createTempDir }) => {
  it(
    'a view declared in TypeScript is created, changed and removed as the docs say',
    async () => {
      const project = sqliteViewProject(createTempDir);
      await project.emit(spec);
      const first = await project.plan('totals');
      await project.editMigration(
        first.migrationTs,
        fillSqliteView('totals', {
          create: `CREATE VIEW IF NOT EXISTS totals AS ${SELECT} GROUP BY customer`,
        }),
      );
      await project.succeed('db', 'migrate');
      execute(
        project.file,
        'INSERT INTO orders (id, customer, price) VALUES (1, 1, 10), (2, 1, 0)',
      );
      expect(rowsOf(project.file, 'SELECT * FROM totals')).toEqual([
        { customer: 1, count: 2, spent: 10 },
      ]);
      const listed = textOf(await project.succeed('db', 'verify'));
      expect(listed).toContain('Schema warnings └─ ⚠ database/totals');
      expect(textOf(await project.succeed('db', 'verify', '--schema-only'))).toContain(
        'SQLite reports no type for "count", "spent", so Prisma checked only that they exist.',
      );

      const sqlOnly = await project.newMigration('paid_orders_only', first.directory);
      await project.editMigration(
        sqlOnly,
        migrationWith(`rawSql({
          id: 'paid-orders-only',
          label: 'Count paid orders only',
          operationClass: 'data',
          invariantId: 'paid-orders-only',
          target: { id: 'sqlite' },
          precheck: [],
          execute: [
            { description: 'Drop the view', sql: 'DROP VIEW "totals"' },
            { description: 'Create the view', sql: 'CREATE VIEW "totals" AS ${SELECT} WHERE price > 0 GROUP BY customer' },
          ],
          postcheck: [],
        }),`),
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
      expect(rowsOf(project.file, 'SELECT * FROM totals')).toEqual([
        { customer: 1, count: 1, spent: 10 },
      ]);
      await project.succeed('db', 'verify');

      await project.emit({ tables });
      const removed = await project.plan('remove_totals');
      expect(textOf(removed.planned)).toContain('View "totals" is no longer in the contract');
      await project.editMigration(
        removed.migrationTs,
        withSteps({ before: 'DROP VIEW "totals"' }, 'sqlite'),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
      expect(stateOf(project.file).relations).toEqual({ orders: 'table' });
    },
    timeouts.spinUpPpgDev,
  );
});
