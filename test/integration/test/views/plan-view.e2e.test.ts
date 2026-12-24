/** The commands that change a database, around a view the contract declares: the steps `migration plan` leaves, the refusals of `db init` and `db update`, and each way forward a refusal names, followed to a signed database. */
import { readFileSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import type { ContractSpec } from './contract-with';
import {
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
      'leads to a migration when the project has none yet',
      onProject(async ({ project, connectionString }) => {
        await project.emit(withoutView);
        await project.succeed('db', 'update');
        await project.emit(next);

        const refused = failureText(await project.run('db', 'update'));
        expect(refused).toContain('plan a migration with `prisma migration plan`');

        const { migrationTs, baselineTs } = await project.plan('add_totals');
        expect(baselineTs).toBeDefined();
        await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
        await project.succeed('db', 'migrate');

        expect(await stateOf(connectionString)).toMatchObject({ relations: { totals: 'v' } });
        await project.succeed('db', 'verify');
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
          expect(failed).toContain('The contract declares view "public"."totals"');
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
      'makes a db update fail with a migration as a way that works',
      onProject(async ({ project, connectionString }) => {
        await project.emit({ ...wide, views: {} });
        await project.succeed('db', 'update');
        await execute(connectionString, VIEW_WITH_REGION);
        await project.emit(wide);
        await project.succeed('db', 'update');
        await project.emit(withView);

        const answer = ['--delete', 'Orders.region'];
        const failed = failureText(await project.run('db', 'update', ...answer));
        expect(failed).toContain('plan a migration with `prisma migration plan`');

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
        expect(failed).toContain('add a `rawSql` step that drops it before the change');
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
        expect(refused).toContain('under the name "totals": table');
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
        const { migrationTs, planned } = await project.plan('to_table');
        expect(textOf(planned)).toContain('becomes a table');
        await project.editMigration(migrationTs, withSteps({ before: 'DROP VIEW totals' }));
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
        expect(refused).toContain('Table "public"."totals" cannot be created');
        await execute(connectionString, 'DROP VIEW totals');
        await project.succeed('db', 'update');
        await project.succeed('db', 'verify');
      }),
      timeouts.spinUpPpgDev,
    );
  });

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

      await project.run('migration', 'plan', '--name', 'init');
      await project.run('migration', 'plan', '--name', 'init', '--from', '@empty');

      expect(readFileSync(migrationTs, 'utf-8')).toBe(filled);
    }),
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
