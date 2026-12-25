/** The commands that change a database, around a view the contract declares: the steps `migration plan` leaves, the refusals of `db init` and `db update`, and each way forward a refusal names, followed to a signed database. */
import { readFileSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import type { ContractSpec } from './contract-with';
import {
  deleteViewStep,
  execute,
  failureText,
  fillView,
  sqlOfComment,
  stateOf,
  textOf,
  viewProject,
  withSteps,
} from './view-project';

const tables = { orders: { customer: 'int4' } } as const;
const totals = { customer: 'int4', count: 'int8' } as const;
const withoutView: ContractSpec = { tables };
const withView: ContractSpec = { tables, views: { totals } };
const wideWithRegion: ContractSpec = {
  tables: { orders: { customer: 'int4', region: 'text' } },
  views: { totals },
};

const SELECT = 'SELECT customer, count(*) AS count FROM orders GROUP BY customer';
const CREATE_VIEW = `CREATE VIEW totals AS ${SELECT}`;
const RELKIND = { view: 'v', 'materialized view': 'm' } as const;
const KINDS = ['view', 'materialized view'] as const;

withTempDir(({ createTempDir }) => {
  function onProject(
    test: (context: {
      readonly project: ReturnType<typeof viewProject>;
      readonly connectionString: string;
    }) => Promise<void>,
  ) {
    return () =>
      withDevDatabase(({ connectionString }) =>
        test({ project: viewProject(createTempDir, connectionString), connectionString }),
      );
  }

  describe('a refusal of an empty database', () => {
    it.each(['init', 'update'])(
      'of db %s leads to migrations that build it',
      (command) =>
        onProject(async ({ project, connectionString }) => {
          await project.emit(withView);

          for (const dryRun of [['--dry-run'], []]) {
            const refused = failureText(await project.run('db', command, ...dryRun));
            expect(refused).toContain('The database has no view "totals".');
            expect(refused).toContain('`prisma migration plan`, with `--from @empty`');
            expect(await stateOf(connectionString)).toEqual({ relations: {}, signed: false });
          }

          const { migrationTs, planned } = await project.plan('init', '--from', '@empty');
          expect(textOf(planned)).toContain('Create view "totals"');
          const unfilled = failureText(await project.run('db', 'migrate'));
          expect(unfilled).toContain('placeholder');
          expect(await stateOf(connectionString)).toMatchObject({ relations: {} });
          await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
          await project.succeed('db', 'migrate');

          expect(await stateOf(connectionString)).toEqual({
            relations: { orders: 'r', totals: 'v' },
            signed: true,
          });
          await project.succeed('db', 'verify');
          await project.succeed('db', command);
        })(),
      timeouts.spinUpPpgDev,
    );

    it(
      'leads to migrations in a project adopted with db sign too',
      onProject(async ({ project, connectionString }) => {
        await execute(
          connectionString,
          'CREATE TABLE orders (id int4 PRIMARY KEY, customer int4 NOT NULL)',
          CREATE_VIEW,
        );
        await project.emit(withView);
        await project.succeed('db', 'sign');

        await withDevDatabase(async ({ connectionString: testDatabase }) => {
          const refused = failureText(await project.run('db', 'init', '--db', testDatabase));
          expect(refused).toContain('`prisma migration plan`, with `--from @empty`');

          const { migrationTs } = await project.plan('baseline', '--from', '@empty');
          await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
          await project.succeed('db', 'migrate', '--db', testDatabase);
          await project.succeed('db', 'verify', '--db', testDatabase);
        });
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );
  });

  describe('a refusal of a database moved by db update, when tables change too', () => {
    const next: ContractSpec = {
      tables: { orders: { customer: 'int4', region: 'text' } },
      views: { totals },
    };

    it(
      'leads to a migration for a database that db migrate changes',
      onProject(async ({ project, connectionString }) => {
        await project.emit(withoutView);
        await project.plan('init');
        await project.succeed('db', 'migrate');
        await project.emit(next);

        const refused = failureText(await project.run('db', 'update'));
        expect(refused).toContain('If you change this database with `prisma db migrate`: run');

        const { migrationTs } = await project.plan('add_totals');
        await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
        await project.succeed('db', 'migrate');

        expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'v' } });
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );

    it(
      'and starting with migrations, whose baseline has a step too, builds an empty database',
      onProject(async ({ project, connectionString }) => {
        await execute(
          connectionString,
          'CREATE TABLE orders (id int4 PRIMARY KEY, customer int4 NOT NULL)',
          CREATE_VIEW,
        );
        await project.emit(withView);
        await project.succeed('db', 'sign');
        await project.emit(next);

        const { migrationTs, baselineTs } = await project.plan('add_region');
        if (baselineTs === undefined) throw new Error('No baseline was written.');
        await project.editMigration(baselineTs, fillView('totals', CREATE_VIEW));
        expect(readFileSync(migrationTs, 'utf-8')).not.toContain('placeholder(');

        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
        await withDevDatabase(async ({ connectionString: empty }) => {
          await project.succeed('db', 'migrate', '--db', empty);
          await project.succeed('db', 'verify', '--db', empty);
        });
      }),
      timeouts.spinUpPpgDev,
    );

    it.each(['init', 'update'])(
      'of db %s leads there without a migration, by taking the view out first',
      (command) =>
        onProject(async ({ project, connectionString }) => {
          await project.emit(withoutView);
          await project.succeed('db', command);
          await project.emit(next);
          const before = await stateOf(connectionString);

          const refused = failureText(await project.run('db', command));
          expect(refused).toMatch(/take the view out of the contract source/i);
          expect(await stateOf(connectionString)).toEqual(before);

          await project.emit({ ...next, views: {} });
          await project.succeed('db', command);
          await execute(connectionString, CREATE_VIEW);
          await project.emit(next);
          await project.succeed('db', command);

          await project.succeed('db', 'verify');
        })(),
      timeouts.spinUpPpgDev,
    );
  });

  it(
    'a refusal when only the view differs leads to correcting the declaration or the view',
    onProject(async ({ project, connectionString }) => {
      await project.emit(withoutView);
      await project.succeed('db', 'update');
      await project.emit(withView);
      await execute(
        connectionString,
        'CREATE VIEW totals AS SELECT customer, 1 AS count FROM orders',
      );

      const refused = failureText(await project.run('db', 'update'));
      expect(refused).toContain(
        'The contract column is "int8" and the database column is "integer".',
      );
      expect(refused).toContain('Either give the field the type the view returns, Int,');
      expect(refused).toContain('then run this command again');

      await project.emit({ tables, views: { totals: { customer: 'int4', count: 'int4' } } });
      await project.succeed('db', 'update');
      await project.succeed('db', 'verify');

      await project.emit(withView);
      await execute(connectionString, 'DROP VIEW totals', CREATE_VIEW);
      await project.succeed('db', 'update');
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  describe.each(KINDS)('the SQL in the comment of a step, for a %s', (kind) => {
    it(
      'creates a new one, also on a database that has it already',
      onProject(async ({ project, connectionString }) => {
        await project.emit(withoutView);
        const { directory } = await project.plan('init');
        await project.emit(withView);
        const { migrationTs } = await project.plan('add_totals', '--from', directory);
        const sql = sqlOfComment(readFileSync(migrationTs, 'utf-8'), kind, SELECT);
        await project.editMigration(migrationTs, fillView('totals', sql));

        await withDevDatabase(async ({ connectionString: hasTheView }) => {
          await execute(
            hasTheView,
            'CREATE TABLE orders (id int4 PRIMARY KEY, customer int4 NOT NULL)',
            `CREATE ${kind} totals AS ${SELECT}`,
          );
          await project.succeed('db', 'migrate', '--db', hasTheView);
          await project.succeed('db', 'verify', '--db', hasTheView);
        });
        await project.succeed('db', 'migrate');

        expect(await stateOf(connectionString)).toEqual({
          relations: { orders: 'r', totals: RELKIND[kind] },
          signed: true,
        });
      }),
      timeouts.spinUpPpgDev,
    );

    it(
      'replaces a changed one',
      onProject(async ({ project, connectionString }) => {
        await project.emit(withView);
        const first = await project.plan('init');
        await project.editMigration(
          first.migrationTs,
          fillView('totals', `CREATE ${kind} totals AS ${SELECT}`),
        );
        await project.succeed('db', 'migrate');

        await project.emit({ tables, views: { totals: { last: 'int4', ...totals } } });
        const { migrationTs } = await project.plan('last_order');
        const sql = sqlOfComment(
          readFileSync(migrationTs, 'utf-8'),
          kind,
          SELECT.replace('customer,', 'max(id) AS last, customer,'),
        );
        await project.editMigration(migrationTs, fillView('totals', sql));
        await project.succeed('db', 'migrate');

        await project.succeed('db', 'verify');
        await withClient(connectionString, async (client) => {
          expect((await client.query('SELECT last FROM totals')).fields).toHaveLength(1);
        });
      }),
      timeouts.spinUpPpgDev,
    );
  });

  describe('a view that reads what a table change touches', () => {
    const wide: ContractSpec = {
      tables: { orders: { customer: 'int4', region: 'text' } },
      views: { totals },
    };
    const VIEW_WITH_REGION = CREATE_VIEW.replace('GROUP', "WHERE region <> '' GROUP");
    const changes: readonly (readonly [string, ContractSpec, readonly string[]])[] = [
      ['drops', withView, ['--delete', 'Orders.region']],
      [
        'changes the type of',
        {
          ...wide,
          tables: { orders: { customer: 'int8', region: 'text' } },
          views: { totals: { ...totals, customer: 'int8' } },
        },
        [],
      ],
    ];

    it.each(changes)(
      'makes a db update that %s its column fail with a way that works',
      (_what, next, answers) =>
        onProject(async ({ project, connectionString }) => {
          await project.emit({ ...wide, views: {} });
          await project.succeed('db', 'update');
          await execute(connectionString, VIEW_WITH_REGION);
          await project.emit(wide);
          await project.succeed('db', 'update');
          const keepsTheView: ContractSpec = { ...next, views: { totals } };
          await project.emit(keepsTheView);

          const failed = failureText(await project.run('db', 'update', ...answers));
          expect(failed).toContain('view totals');
          expect(failed).toContain('drop it with `DROP VIEW "public"."totals"`');
          expect(failed).not.toMatch(/Drop or change view/);

          await project.emit({ ...next, views: {} });
          await execute(connectionString, 'DROP VIEW totals');
          await project.succeed('db', 'update', ...answers);
          await execute(connectionString, CREATE_VIEW);
          await project.emit(next);
          await project.succeed('db', 'update');
          await project.succeed('db', 'verify');
        })(),
      timeouts.spinUpPpgDev,
    );

    it(
      'makes a db update fail with a migration as a way that works too',
      onProject(async ({ project }) => {
        await project.emit(wide);
        const first = await project.plan('init');
        await project.editMigration(first.migrationTs, fillView('totals', VIEW_WITH_REGION));
        await project.succeed('db', 'migrate');
        await project.emit(withView);

        const answer = ['--delete', 'Orders.region'];
        const failed = failureText(await project.run('db', 'update', ...answer));
        expect(failed).toContain('If you change this database with `prisma db migrate`: run');

        const { migrationTs } = await project.plan('drop_region', ...answer);
        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP VIEW totals', after: CREATE_VIEW }),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );

    it(
      'makes db migrate fail with a way that works',
      onProject(async ({ project }) => {
        await project.emit(wide);
        const first = await project.plan('init');
        await project.editMigration(first.migrationTs, fillView('totals', VIEW_WITH_REGION));
        await project.succeed('db', 'migrate');
        await project.emit(withView);
        const { migrationTs } = await project.plan('drop_region', '--delete', 'Orders.region');

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain('add a `rawSql` step before the one that fails, which drops it');
        expect(failed).toMatch(/migration "\d{8}T\d{4}_drop_region"/);

        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP VIEW totals', after: CREATE_VIEW }),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );
  });

  describe('a model that moves', () => {
    const asTable: ContractSpec = { tables: { ...tables, totals: { customer: 'int4' } } };

    it(
      'from a table to a view and back keeps to the SQL of the user',
      onProject(async ({ project, connectionString }) => {
        await project.emit(asTable);
        const init = await project.plan('init');
        await project.succeed('db', 'migrate');

        await project.emit(withView);
        const refused = failureText(await project.run('db', 'update', '--dry-run'));
        expect(refused).toContain('under its name: table');
        const toView = await project.plan(
          'to_view',
          '--from',
          init.directory,
          '--delete',
          'Totals',
        );
        await project.editMigration(
          toView.migrationTs,
          fillView(
            'totals',
            sqlOfComment(readFileSync(toView.migrationTs, 'utf-8'), 'view', SELECT),
          ),
        );
        await project.succeed('db', 'migrate');
        expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'v' } });

        await project.emit(asTable);
        const { migrationTs } = await project.plan('to_table');
        expect(failureText(await project.run('db', 'migrate'))).toContain('UNFILLED_PLACEHOLDER');
        await project.editMigration(
          migrationTs,
          fillView('totals', sqlOfComment(readFileSync(migrationTs, 'utf-8'), 'view', '')),
        );
        await project.succeed('db', 'migrate');
        expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'r' } });
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );

    it(
      'from a view to a table is refused by db update until the view is dropped',
      onProject(async ({ project, connectionString }) => {
        await project.emit(withoutView);
        await project.succeed('db', 'update');
        await execute(connectionString, CREATE_VIEW);
        await project.emit(withView);
        await project.succeed('db', 'update');
        await project.emit(asTable);

        const refused = failureText(await project.run('db', 'update'));
        expect(refused).toContain('A table cannot have the name of view "public"."totals" yet');
        await execute(connectionString, 'DROP VIEW totals');
        await project.succeed('db', 'update');
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );
  });

  describe('a table that is renamed to the name of a view that leaves the contract', () => {
    const renamed: ContractSpec = {
      tables: { totals: { customer: 'int4' } },
      modelNames: { tables: { totals: 'Orders' } },
    };

    it(
      'gets its name in a migration, after a step that drops the view',
      onProject(async ({ project, connectionString }) => {
        await project.emit(withView);
        const init = await project.plan('init');
        await project.editMigration(init.migrationTs, fillView('totals', CREATE_VIEW));
        await project.succeed('db', 'migrate');
        await project.emit(renamed);

        const { migrationTs } = await project.plan('rename_orders');
        await project.editMigration(
          migrationTs,
          fillView('totals', sqlOfComment(readFileSync(migrationTs, 'utf-8'), 'view', '')),
        );
        await project.succeed('db', 'migrate');

        expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'r' } });
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );

    it(
      'is refused by db update until the view is dropped',
      onProject(async ({ project, connectionString }) => {
        await project.emit(withoutView);
        await project.succeed('db', 'update');
        await execute(connectionString, CREATE_VIEW);
        await project.emit(withView);
        await project.succeed('db', 'update');
        await project.emit(renamed);

        for (const dryRun of [['--dry-run'], []]) {
          expect(failureText(await project.run('db', 'update', ...dryRun))).toContain(
            'A table cannot have the name of view "public"."totals" yet',
          );
        }
        await execute(connectionString, 'DROP VIEW totals');
        await project.succeed('db', 'update');

        expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'r' } });
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );
  });

  it(
    'a table that moves to the schema of a view with its name gets a step that drops the view first',
    onProject(async ({ project }) => {
      await project.emit({
        tables,
        views: { orders: { customer: 'int4' } },
        viewSchema: 'billing',
        modelNames: { views: { orders: 'Sums' } },
      });
      const init = await project.plan('init');
      await project.editMigration(
        init.migrationTs,
        fillView(
          'orders',
          'CREATE VIEW billing.orders AS SELECT customer FROM public.orders',
          'billing',
        ),
      );
      await project.succeed('db', 'migrate');
      await project.emit({ tables, tableSchema: 'billing' });

      const { migrationTs } = await project.plan(
        'move_orders',
        '--rename',
        'public.Orders:billing.Orders',
      );
      await project.editMigration(
        migrationTs,
        fillView('orders', sqlOfComment(readFileSync(migrationTs, 'utf-8'), 'view', ''), 'billing'),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'a view in the way of a table on its way to another name is dropped, and is not said to stay',
    onProject(async ({ project }) => {
      await project.emit({
        tables,
        views: { orders: { customer: 'int4' } },
        viewSchema: 'billing',
        modelNames: { views: { orders: 'Sums' } },
      });
      const init = await project.plan('init');
      const create = 'CREATE VIEW billing.orders AS SELECT customer FROM public.orders';
      await project.editMigration(init.migrationTs, fillView('orders', create, 'billing'));
      await project.succeed('db', 'migrate');
      await project.emit({
        tables: { purchases: { customer: 'int4' } },
        tableSchema: 'billing',
        modelNames: { tables: { purchases: 'Orders' } },
      });

      const { migrationTs, planned } = await project.plan(
        'move_orders',
        '--rename',
        'public.Orders:billing.Orders',
      );
      expect(textOf(planned)).not.toContain('leaves it in the database');
      await project.editMigration(
        migrationTs,
        fillView('orders', sqlOfComment(readFileSync(migrationTs, 'utf-8'), 'view', ''), 'billing'),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'a view that takes the name a renamed table had is created after the rename',
    onProject(async ({ project }) => {
      await project.emit({
        tables: { totals: { customer: 'int4' } },
        modelNames: { tables: { totals: 'Orders' } },
      });
      const init = await project.plan('init');
      await project.succeed('db', 'migrate');
      await project.emit(withView);

      const { migrationTs } = await project.plan('free_totals', '--from', init.directory);
      const source = readFileSync(migrationTs, 'utf-8');
      expect(source).not.toContain('control policy');
      await project.editMigration(
        migrationTs,
        fillView('totals', sqlOfComment(source, 'view', SELECT)),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'a view the contract no longer declares stays, and the plan says so',
    onProject(async ({ project, connectionString }) => {
      await project.emit(withView);
      const { migrationTs } = await project.plan('init');
      await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
      await project.succeed('db', 'migrate');
      await project.emit(withoutView);

      const planned = await project.succeed('migration', 'plan', '--name', 'without_totals');
      expect(textOf(planned)).toContain(
        'View "public"."totals" is no longer in the contract, and this plan leaves it in the database.',
      );
      await project.succeed('db', 'migrate');

      expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'v' } });
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'planning again keeps the SQL of a step that is filled in',
    onProject(async ({ project }) => {
      await project.emit(withView);
      const { migrationTs } = await project.plan('init');
      await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
      const filled = readFileSync(migrationTs, 'utf-8');

      const again = await project.plan('again', '--from', '@empty');

      expect(readFileSync(again.migrationTs, 'utf-8')).toContain('placeholder(');
      expect(readFileSync(migrationTs, 'utf-8')).toBe(filled);
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'the step of a declaration that is only corrected can be deleted, as its comment says',
    onProject(async ({ project, connectionString }) => {
      await execute(
        connectionString,
        'CREATE TABLE orders (id int4 PRIMARY KEY, customer int4 NOT NULL)',
        CREATE_VIEW,
      );
      await project.emit({ tables, views: { totals: { customer: 'int4' } } });
      await project.succeed('db', 'sign');
      await project.emit(withView);

      const { migrationTs } = await project.plan('declare_count');
      await project.editMigration(migrationTs, deleteViewStep);
      await project.succeed('db', 'migrate');

      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  describe('a view that 8.0 declared as a table Prisma does not manage', () => {
    const workaround: ContractSpec = { tables, unmanagedTables: { totals } };

    it(
      'moves to a view on a signed database and on an empty one, with the SQL of the comment',
      onProject(async ({ project, connectionString }) => {
        await execute(
          connectionString,
          'CREATE TABLE orders (id int4 PRIMARY KEY, customer int4 NOT NULL)',
          CREATE_VIEW,
        );
        await project.emit(workaround);
        await project.succeed('db', 'sign');
        await project.emit(withView);

        const { migrationTs } = await project.plan('to_view');
        const source = readFileSync(migrationTs, 'utf-8');
        expect(source).not.toContain('dropTable');
        await project.editMigration(
          migrationTs,
          fillView('totals', sqlOfComment(source, 'view', SELECT)),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');

        await withDevDatabase(async ({ connectionString: empty }) => {
          await project.succeed('db', 'migrate', '--db', empty);
          await project.succeed('db', 'verify', '--db', empty);
        });
      }),
      timeouts.spinUpPpgDev,
    );

    it.each(['external', 'observed'] as const)(
      'moves to a view by db update alone, from an %s table',
      (unmanagedPolicy) =>
        onProject(async ({ project, connectionString }) => {
          await execute(
            connectionString,
            'CREATE TABLE orders (id int4 PRIMARY KEY, customer int4 NOT NULL)',
            CREATE_VIEW,
          );
          await project.emit({ ...workaround, unmanagedPolicy });
          if (unmanagedPolicy === 'observed') await project.succeed('db', 'sign');
          await project.emit(withView);

          await project.succeed('db', 'update');

          await project.succeed('db', 'verify');
          expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'v' } });
        })(),
      timeouts.spinUpPpgDev,
    );
  });

  it(
    'a view that was observed gets its SQL into a migration, for an empty database too',
    onProject(async ({ project, connectionString }) => {
      await project.emit({ ...withView, observed: ['totals'] });
      await project.plan('init');
      await project.succeed('db', 'migrate');
      await execute(connectionString, CREATE_VIEW);
      await project.emit(withView);

      const { migrationTs } = await project.plan('own_totals');
      await project.editMigration(
        migrationTs,
        fillView('totals', sqlOfComment(readFileSync(migrationTs, 'utf-8'), 'view', SELECT)),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
      await withDevDatabase(async ({ connectionString: empty }) => {
        await project.succeed('db', 'migrate', '--db', empty);
        await project.succeed('db', 'verify', '--db', empty);
      });
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'a view that was observed with another column type is created anew, as the comment says',
    onProject(async ({ project, connectionString }) => {
      await project.emit({
        tables,
        views: { totals: { customer: 'int4', count: 'int4' } },
        observed: ['totals'],
      });
      await project.plan('init');
      await project.succeed('db', 'migrate');
      await execute(connectionString, CREATE_VIEW.replace('count(*)', 'count(*)::int4'));
      await project.emit(withView);

      const { migrationTs } = await project.plan('own_totals');
      const source = readFileSync(migrationTs, 'utf-8');
      const drop = 'DROP VIEW IF EXISTS "public"."totals";';
      expect(source).toContain(`begin the string with ${drop}`);
      await project.editMigration(
        migrationTs,
        fillView('totals', `${drop} ${sqlOfComment(source, 'view', SELECT)}`),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
      await withDevDatabase(async ({ connectionString: empty }) => {
        await project.succeed('db', 'migrate', '--db', empty);
        await project.succeed('db', 'verify', '--db', empty);
      });
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'a view that blocks the repair of a table that drifted leads to no migration, because none can be planned',
    onProject(async ({ project, connectionString }) => {
      await project.emit(withoutView);
      await project.succeed('db', 'update');
      await execute(connectionString, CREATE_VIEW);
      await project.emit(withView);
      await project.succeed('db', 'update');
      await execute(
        connectionString,
        'ALTER TABLE orders ADD COLUMN extra int4',
        'DROP VIEW totals',
        CREATE_VIEW.replace('GROUP', 'WHERE extra IS NULL GROUP'),
      );

      const answer = ['--delete', 'public.orders.extra'];
      const failed = failureText(await project.run('db', 'update', ...answer));
      expect(failed).toContain('cannot run while view totals depends on');
      expect(failed).not.toContain('prisma migration plan');

      await project.emit(withoutView);
      await execute(connectionString, 'DROP VIEW totals');
      await project.succeed('db', 'update', ...answer);
      await execute(connectionString, CREATE_VIEW);
      await project.emit(withView);
      await project.succeed('db', 'update');
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  describe('a view that another view reads', () => {
    const A_TOP = 'CREATE VIEW a_top AS SELECT customer, region FROM orders';
    const A_TOP_NARROW = 'CREATE VIEW a_top AS SELECT customer FROM orders';
    const B_MID = 'CREATE VIEW b_mid AS SELECT customer FROM a_top';
    const both: ContractSpec = {
      tables: { orders: { customer: 'int4', region: 'text' } },
      views: { a_top: { customer: 'int4' }, b_mid: { customer: 'int4' } },
    };

    async function withBothViews(project: ReturnType<typeof viewProject>, spec: ContractSpec) {
      await project.emit(spec);
      const { migrationTs } = await project.plan('init');
      await project.editMigration(migrationTs, (source) =>
        fillView('b_mid', B_MID)(fillView('a_top', A_TOP)(source)),
      );
      await project.succeed('db', 'migrate');
    }

    it(
      'is dropped with it, before a table change that both block',
      onProject(async ({ project }) => {
        await withBothViews(project, both);
        await project.emit({ ...both, tables });
        const { migrationTs } = await project.plan('drop_region', '--delete', 'Orders.region');

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain('`DROP VIEW "public"."a_top", "public"."b_mid"`');

        await project.editMigration(
          migrationTs,
          withSteps({
            before: 'DROP VIEW "public"."a_top", "public"."b_mid"',
            after: `${A_TOP_NARROW}; ${B_MID}`,
          }),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );

    it(
      'makes the SQL of its own step fail with a way that works',
      onProject(async ({ project }) => {
        await withBothViews(project, both);
        await project.emit({
          ...both,
          views: { a_top: { customer: 'int4', region: 'text' }, b_mid: { customer: 'int4' } },
        });
        const { migrationTs } = await project.plan('show_region');
        const step = sqlOfComment(
          readFileSync(migrationTs, 'utf-8'),
          'view',
          'SELECT customer, region FROM orders',
        );
        await project.editMigration(migrationTs, fillView('a_top', step));

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain('Replace view "a_top" cannot run while view b_mid depends on');
        expect(failed).toContain('add a `rawSql` step before the one that fails');
        expect(failed).not.toMatch(/Drop or change view/);

        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP VIEW "public"."b_mid"', after: B_MID }),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );
  });

  it(
    'a view that leaves the contract with what it reads fails with a way that builds an empty database',
    onProject(async ({ project }) => {
      const invoices: ContractSpec = {
        tables: { ...tables, invoices: { customer: 'int4' } },
        views: { totals },
      };
      await project.emit(invoices);
      const first = await project.plan('init');
      await project.editMigration(
        first.migrationTs,
        fillView('totals', CREATE_VIEW.replace('FROM orders', 'FROM invoices')),
      );
      await project.emit(withoutView);
      const { migrationTs, planned } = await project.plan(
        'without_invoices',
        '--from',
        first.directory,
        '--delete',
        'Invoices',
      );
      expect(textOf(planned)).toContain('for a migration, in a `rawSql` step before the change');

      const failed = failureText(await project.run('db', 'migrate'));
      expect(failed).toMatch(
        /change its migration\.ts: add a `rawSql` step before the one that fails/,
      );
      expect(failed).toMatch(/migration "\d{8}T\d{4}_without_invoices"/);

      await project.editMigration(
        migrationTs,
        withSteps({ before: 'DROP VIEW "public"."totals"' }),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'an observed view that blocks a table change gets the ordinary advice',
    onProject(async ({ project, connectionString }) => {
      const observed = { observed: ['totals'] };
      await project.emit({ ...wideWithRegion, ...observed });
      await project.succeed('db', 'update');
      await execute(connectionString, CREATE_VIEW.replace('GROUP', "WHERE region <> '' GROUP"));
      await project.emit({ ...withView, ...observed });

      const answer = ['--delete', 'Orders.region'];
      const failed = failureText(await project.run('db', 'update', ...answer));
      expect(failed).toContain('Drop or change view totals in the database yourself');

      await execute(connectionString, 'DROP VIEW totals');
      await project.succeed('db', 'update', ...answer);
      await project.succeed('db', 'verify');
    }),
    timeouts.spinUpPpgDev,
  );

  it.each(['init', 'update'])(
    'a refusal of db %s for a view in a schema the database lacks leads to creating what the view needs',
    (command) =>
      onProject(async ({ project, connectionString }) => {
        const audited: ContractSpec = {
          tables,
          views: { states: { state: 'state' } },
          viewSchema: 'audit',
        };
        await project.emit(withoutView);
        await project.succeed('db', command);
        await project.emit(audited);

        const refused = failureText(await project.run('db', command));
        expect(refused).toMatch(/take the view out of the contract source/i);
        expect(refused).toContain('its schema, and the enum types it returns');

        await project.emit(withoutView);
        await project.succeed('db', command);
        await execute(
          connectionString,
          'CREATE SCHEMA IF NOT EXISTS audit',
          "CREATE TYPE audit.state AS ENUM ('open', 'paid')",
          "CREATE VIEW audit.states AS SELECT 'open'::audit.state AS state",
        );
        await project.emit(audited);
        await project.succeed('db', command);
        await project.succeed('db', 'verify');
      })(),
    timeouts.spinUpPpgDev,
  );

  it(
    'an observed view that is missing only warns',
    onProject(async ({ project, connectionString }) => {
      await project.emit({ ...withView, observed: ['totals'] });

      const updated = await project.succeed('db', 'update');

      expect(textOf(updated)).toContain('The database has no view "totals".');
      expect(await stateOf(connectionString)).toEqual({ relations: { orders: 'r' }, signed: true });
    }),
    timeouts.spinUpPpgDev,
  );

  it(
    'the enum type of a schema that has only views is compared, and nothing else in it',
    onProject(async ({ project, connectionString }) => {
      await execute(
        connectionString,
        'CREATE SCHEMA audit',
        "CREATE TYPE audit.state AS ENUM ('paid', 'open')",
        'CREATE TABLE audit.stray (id int4)',
        "CREATE VIEW audit.states AS SELECT 'open'::audit.state AS state",
      );
      await project.emit({ views: { states: { state: 'state' } }, viewSchema: 'audit' });

      const refused = failureText(await project.run('db', 'sign'));
      expect(refused).toContain('state');
      expect(refused).not.toContain('stray');

      await execute(
        connectionString,
        'DROP VIEW audit.states',
        'DROP TYPE audit.state',
        "CREATE TYPE audit.state AS ENUM ('open', 'paid')",
        "CREATE VIEW audit.states AS SELECT 'open'::audit.state AS state",
      );
      await project.succeed('db', 'sign');
      await project.succeed('db', 'update');
    }),
    timeouts.spinUpPpgDev,
  );
});
