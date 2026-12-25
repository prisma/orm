/** The commands that change a SQLite database, around a view the contract declares: the steps `migration plan` leaves, the refusals of `db init` and `db update`, and each way forward a text names, followed to a signed database. */
import { copyFileSync, readFileSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  execute,
  fillSqliteView,
  rowsOf,
  type SqliteSpec,
  sqliteViewProject,
  statementsOfComment,
  stateOf,
} from './sqlite-view-project';
import { deleteViewStep, failureText, textOf, withSteps } from './view-project';

const tables = { orders: { customer: 'Int' } } as const;
const wideTables = { orders: { customer: 'Int', region: 'String' } } as const;
const totals = { customer: 'Int', count: 'BigInt' } as const;
const withoutView: SqliteSpec = { tables };
const withView: SqliteSpec = { tables, views: { totals } };

const SELECT = 'SELECT customer, cast(count(*) AS integer) AS count FROM orders GROUP BY customer';
const CREATE_VIEW = `CREATE VIEW totals AS ${SELECT}`;

type Project = ReturnType<typeof sqliteViewProject>;

/** A copy of the project's database, for a second way forward from the same state. */
function copyOf({ file }: Project): string {
  const copy = `${file}.copy`;
  copyFileSync(file, copy);
  return copy;
}

withTempDir(({ createTempDir }) => {
  const onProject = (test: (project: Project) => Promise<void>) => () =>
    test(sqliteViewProject(createTempDir));
  const timeout = timeouts.spinUpPpgDev;

  /** Applies the contract without its view, creates the view by hand, and applies the whole contract. */
  async function moveByDbUpdate(project: Project, spec: SqliteSpec, ...sql: readonly string[]) {
    await project.emit({ ...spec, views: {} });
    await project.succeed('db', 'update');
    execute(project.file, ...sql);
    await project.emit(spec);
    await project.succeed('db', 'update');
  }

  async function migrated(project: Project, spec: SqliteSpec, create = CREATE_VIEW) {
    await project.emit(spec);
    const { migrationTs } = await project.plan('init');
    await project.editMigration(migrationTs, fillSqliteView('totals', { create }));
    await project.succeed('db', 'migrate');
  }

  describe('a refusal of an empty database', () => {
    it.each(['init', 'update'])(
      'of db %s leads to migrations that build it',
      (command) =>
        onProject(async (project) => {
          await project.emit(withView);

          for (const dryRun of [['--dry-run'], []]) {
            const refused = failureText(await project.run('db', command, ...dryRun));
            expect(refused).toContain('The database has no view "totals".');
            expect(refused).toContain('`prisma migration plan`, with `--from @empty`');
          }

          const { migrationTs, planned } = await project.plan('init', '--from', '@empty');
          expect(textOf(planned)).toContain('Create view "totals"');
          expect(failureText(await project.run('db', 'migrate'))).toContain('placeholder');
          await project.editMigration(
            migrationTs,
            fillSqliteView('totals', { create: CREATE_VIEW }),
          );
          await project.succeed('db', 'migrate');

          expect(stateOf(project.file)).toEqual({
            relations: { orders: 'table', totals: 'view' },
            signed: true,
          });
          await project.succeed('db', 'verify');
          await project.succeed('db', command);
        })(),
      timeout,
    );

    it(
      'leads to migrations in a project adopted with db sign too',
      onProject(async (project) => {
        execute(
          project.file,
          'CREATE TABLE orders (id integer NOT NULL PRIMARY KEY, customer integer NOT NULL)',
          CREATE_VIEW,
        );
        await project.emit(withView);
        await project.succeed('db', 'sign');

        const other = ['--db', project.otherFile];
        const refused = failureText(await project.run('db', 'init', ...other));
        expect(refused).toContain('`prisma migration plan`, with `--from @empty`');
        const { migrationTs } = await project.plan('baseline', '--from', '@empty');
        await project.editMigration(migrationTs, fillSqliteView('totals', { create: CREATE_VIEW }));
        await project.succeed('db', 'migrate', ...other);
        await project.succeed('db', 'verify', ...other);

        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );
  });

  describe('a refusal of a database moved by db update, when tables change too', () => {
    const next: SqliteSpec = { tables: wideTables, views: { totals } };

    it(
      'leads to a migration for a database that db migrate changes',
      onProject(async (project) => {
        await project.emit(withoutView);
        await project.plan('init');
        await project.succeed('db', 'migrate');
        await project.emit(next);

        const refused = failureText(await project.run('db', 'update'));
        expect(refused).toContain('If you change this database with `prisma db migrate`: run');

        const { migrationTs } = await project.plan('add_totals');
        await project.editMigration(migrationTs, fillSqliteView('totals', { create: CREATE_VIEW }));
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'leads to an update without the view, and then one with it',
      onProject(async (project) => {
        await project.emit(withoutView);
        await project.succeed('db', 'update');
        await project.emit(next);

        const refused = failureText(await project.run('db', 'update'));
        expect(refused).toMatch(/take the view out of the contract source/i);
        expect(stateOf(project.file).relations).toEqual({ orders: 'table' });

        await moveByDbUpdate(project, next, CREATE_VIEW);
        await project.succeed('db', 'verify');
      }),
      timeout,
    );
  });

  it(
    'a refusal when only the view differs leads to correcting the declaration or the view',
    onProject(async (project) => {
      await moveByDbUpdate(project, withView, CREATE_VIEW);

      await project.emit({ tables, views: { totals: { customer: 'Int', count: 'String' } } });
      const refused = failureText(await project.run('db', 'update'));
      expect(refused).toContain('such as Int or BigInt,');
      expect(refused).toContain('cast(<expression> as text)');
      expect(refused).toContain('Create or change each view with your own SQL');

      execute(project.file, 'DROP VIEW totals', CREATE_VIEW.replace('AS integer', 'AS text'));
      await project.succeed('db', 'update');
      await project.succeed('db', 'verify');

      await project.emit(withView);
      failureText(await project.run('db', 'update'));
      execute(project.file, 'DROP VIEW totals', CREATE_VIEW);
      await project.succeed('db', 'update');
      await project.succeed('db', 'verify');
    }),
    timeout,
  );

  describe('the steps of a migration', () => {
    it(
      'for a new view keep the one a database has, with the SQL of the comment',
      onProject(async (project) => {
        await project.emit(withoutView);
        await project.plan('init');
        await project.succeed('db', 'migrate');
        execute(project.file, CREATE_VIEW);
        await project.emit(withView);

        const { migrationTs } = await project.plan('add_totals');
        const [create] = statementsOfComment(readFileSync(migrationTs, 'utf-8'), SELECT);
        await project.editMigration(
          migrationTs,
          fillSqliteView('totals', { create: create ?? '' }),
        );
        for (const database of [[], ['--db', project.otherFile]]) {
          await project.succeed('db', 'migrate', ...database);
          await project.succeed('db', 'verify', ...database);
        }
      }),
      timeout,
    );

    it(
      'for a changed view drop and create it, with the SQL of the comment',
      onProject(async (project) => {
        await migrated(project, withView);
        await project.emit({ tables, views: { totals: { last: 'Int', ...totals } } });

        const { migrationTs } = await project.plan('add_last');
        const source = readFileSync(migrationTs, 'utf-8');
        expect(source).toContain('column "last" of type integer is new');
        const [drop, create] = statementsOfComment(
          source,
          SELECT.replace('customer,', 'customer, cast(max(id) AS integer) AS last,'),
        );
        await project.editMigration(
          migrationTs,
          fillSqliteView('totals', { drop: drop ?? '', create: create ?? '' }),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
        expect(rowsOf(project.file, 'SELECT last FROM totals')).toEqual([]);
      }),
      timeout,
    );

    it(
      'for a corrected declaration are deleted',
      onProject(async (project) => {
        await migrated(project, withView, CREATE_VIEW);
        execute(project.file, 'DROP VIEW totals', CREATE_VIEW.replace('AS integer', 'AS real'));
        await project.emit({ tables, views: { totals: { customer: 'Int', count: 'Float' } } });

        const { migrationTs } = await project.plan('correct_totals');
        await project.editMigration(migrationTs, (source) =>
          deleteViewStep(source).replace(/import \{[^}]*placeholder[^}]*\} from[^;]*;/, (line) =>
            line.replace(/, (placeholder|rawSql)|(placeholder|rawSql), /g, ''),
          ),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'hold one statement in each string, which the check after the run says when a second is lost',
      onProject(async (project) => {
        await project.emit(withView);
        const { migrationTs } = await project.plan('init');
        await project.editMigration(
          migrationTs,
          fillSqliteView('totals', { create: `DROP VIEW IF EXISTS totals; ${CREATE_VIEW}` }),
        );

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain('The database has no view "totals".');
        expect(failed).toContain('Prisma runs only the first statement of a string');
        expect(stateOf(project.file).relations).toEqual({});

        await project.editMigration(migrationTs, (source) =>
          source.replace('DROP VIEW IF EXISTS totals; ', ''),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );
  });

  it(
    'a mistake in the SQL of a new view fails the run, which says so and changes nothing',
    onProject(async (project) => {
      await project.emit(withView);
      const { migrationTs } = await project.plan('init');
      const wrong = CREATE_VIEW.replace('FROM orders', 'FROM order_lines');
      await project.editMigration(migrationTs, fillSqliteView('totals', { create: wrong }));

      const failed = failureText(await project.run('db', 'migrate'));
      expect(failed).toContain('"totals": no such table: main.order_lines');
      expect(failed).toContain('If the SQL of the view itself is wrong, correct that instead.');
      expect(stateOf(project.file).relations).toEqual({});

      await project.editMigration(migrationTs, (source) => source.replace('order_lines', 'orders'));
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
    }),
    timeout,
  );

  describe('a table change under a view', () => {
    const wide: SqliteSpec = {
      tables: wideTables,
      defaults: { 'orders.region': 'north' },
      views: { totals },
    };
    const otherDefault: SqliteSpec = { ...wide, defaults: { 'orders.region': 'south' } };
    const VIEW_WITH_REGION = CREATE_VIEW.replace('GROUP', "WHERE region <> '' GROUP");
    const changes: readonly (readonly [string, SqliteSpec, readonly string[]])[] = [
      ['drops a column that it reads', withView, ['--delete', 'Orders.region']],
      ['changes the default of a column', otherDefault, []],
    ];

    it.each(changes)(
      'fails a db update that %s with a way that works',
      (_what, next, answers) =>
        onProject(async (project) => {
          await moveByDbUpdate(project, wide, VIEW_WITH_REGION);
          await project.emit(next);

          const failed = failureText(await project.run('db', 'update', ...answers));
          expect(failed).toContain('because of view "totals"');
          expect(failed).toContain('drop it with `DROP VIEW "totals"`');
          expect(failed).not.toMatch(/Drop or change view/);
          expect(stateOf(project.file).relations).toEqual({ orders: 'table', totals: 'view' });
          expect(rowsOf(project.file, 'SELECT * FROM totals')).toEqual([]);

          await project.emit({ ...next, views: {} });
          execute(project.file, 'DROP VIEW totals');
          await project.succeed('db', 'update', ...answers);
          execute(project.file, CREATE_VIEW);
          await project.emit(next);
          await project.succeed('db', 'update');
          await project.succeed('db', 'verify');
        })(),
      timeout,
    );

    it.each(changes)(
      'fails a migration that %s, and names the steps that make it work',
      (_what, next, answers) =>
        onProject(async (project) => {
          await migrated(project, wide, VIEW_WITH_REGION);
          await project.emit(next);
          const refused = failureText(await project.run('db', 'update', ...answers));
          expect(refused).toContain('If you change this database with `prisma db migrate`: run');

          const { migrationTs, directory } = await project.plan('change_orders', ...answers);
          const failed = failureText(await project.run('db', 'migrate'));
          expect(failed).toContain(`has applied migration "${directory}", change its migration.ts`);
          expect(failed).toContain('add a `rawSql` step before the one that fails');

          await project.editMigration(
            migrationTs,
            withSteps({ before: 'DROP VIEW "totals"', after: CREATE_VIEW }, 'sqlite'),
          );
          await project.succeed('db', 'migrate');
          await project.succeed('db', 'verify');
        })(),
      timeout,
    );

    it(
      'names every view in the way of a rebuild, also one that reads another and one nobody declared',
      onProject(async (project) => {
        const reader = { count: 'BigInt' } as const;
        const both: SqliteSpec = { ...wide, views: { totals, reader } };
        const READER = 'CREATE VIEW reader AS SELECT count FROM totals';
        const STRAY = 'CREATE VIEW "a stray" AS SELECT region FROM orders';
        await moveByDbUpdate(project, both, CREATE_VIEW, READER, STRAY);
        await project.emit({ ...otherDefault, views: { totals, reader } });

        const failed = failureText(await project.run('db', 'update'));
        expect(failed).toContain('because of views "a stray", "reader" and "totals"');
        expect(failed).toContain('`DROP VIEW "reader"` and `DROP VIEW "totals"`');
        expect(failed).toContain('Also drop or change view "a stray" in the database yourself.');

        await project.emit({ ...otherDefault, views: {} });
        execute(project.file, 'DROP VIEW reader', 'DROP VIEW totals', 'DROP VIEW "a stray"');
        await project.succeed('db', 'update');
        execute(project.file, CREATE_VIEW, READER, STRAY);
        await project.emit({ ...otherDefault, views: { totals, reader } });
        await project.succeed('db', 'update');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'fails under an observed view with the ordinary advice, which works',
      onProject(async (project) => {
        const observed = { observed: ['totals'] };
        await moveByDbUpdate(project, { ...wide, ...observed }, CREATE_VIEW);
        await project.emit({ ...otherDefault, ...observed });

        const failed = failureText(await project.run('db', 'update'));
        expect(failed).toContain('Drop or change view "totals"');
        expect(failed).not.toContain('contract source');

        execute(project.file, 'DROP VIEW totals');
        await project.succeed('db', 'update');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'that renames a column is found when it renames a column of the view, and works with an alias',
      onProject(async (project) => {
        const renamed: SqliteSpec = {
          tables: { orders: { buyer: 'Int' } },
          views: { totals },
        };
        await migrated(project, withView);
        await project.emit(renamed);

        const rename = ['--rename', 'Orders.customer:Orders.buyer'];
        const { migrationTs } = await project.plan('rename_customer', ...rename);
        expect(failureText(await project.run('db', 'migrate'))).toContain(
          'The view has no column "customer".',
        );

        await project.editMigration(
          migrationTs,
          withSteps(
            {
              before: 'DROP VIEW totals',
              after: CREATE_VIEW.replace('SELECT customer,', 'SELECT buyer AS customer,').replace(
                'BY customer',
                'BY buyer',
              ),
            },
            'sqlite',
          ),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );
  });

  describe('a table that is dropped under a view, which SQLite allows', () => {
    const both: SqliteSpec = {
      tables: { orders: { customer: 'Int' }, other: { note: 'String' } },
      views: { totals },
    };
    const dropped: SqliteSpec = { tables: { other: { note: 'String' } }, views: { totals } };
    const drop = ['--delete', 'Orders'];
    const OTHER_SELECT = CREATE_VIEW.replace('FROM orders', 'FROM other')
      .replaceAll('customer', 'id')
      .replace('SELECT id,', 'SELECT id AS customer,');

    it(
      'fails a db update, changes nothing, and gives a way that works',
      onProject(async (project) => {
        await moveByDbUpdate(project, both, CREATE_VIEW.replace('FROM orders', 'FROM Orders'));
        await project.emit(dropped);

        const failed = failureText(await project.run('db', 'update', ...drop));
        expect(failed).toContain('"totals": no such table: main.Orders');
        expect(failed).toContain('take the view out of the contract source');
        expect(stateOf(project.file).relations).toMatchObject({ orders: 'table' });

        await project.emit({ ...dropped, views: {} });
        execute(project.file, 'DROP VIEW totals');
        await project.succeed('db', 'update', ...drop);
        execute(project.file, OTHER_SELECT);
        await project.emit(dropped);
        await project.succeed('db', 'update');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'fails a migration, and names the steps that make it work',
      onProject(async (project) => {
        await migrated(project, both);
        await project.emit(dropped);
        const { migrationTs, directory } = await project.plan('drop_orders', ...drop);

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain(`has applied migration "${directory}"`);
        expect(failed).toContain('add a `rawSql` step before the change that breaks it');

        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP VIEW totals', after: OTHER_SELECT }, 'sqlite'),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'fails a step of the user that drops it under an observed view, and changes nothing',
      onProject(async (project) => {
        const observed: SqliteSpec = { ...both, observed: ['totals'] };
        await moveByDbUpdate(project, observed, CREATE_VIEW.replace('FROM orders', 'FROM stray'));
        execute(
          project.file,
          'CREATE TABLE stray (id integer PRIMARY KEY, customer integer)',
          'INSERT INTO stray VALUES (1, 1)',
        );
        await project.plan('init', '--from', '@empty');
        await project.emit({ ...observed, tables: { ...both.tables, more: { note: 'String' } } });
        const { migrationTs } = await project.plan('add_more');
        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP TABLE stray' }, 'sqlite'),
        );

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain('"totals": no such table: main.stray');
        expect(rowsOf(project.file, 'SELECT count FROM totals')).toEqual([{ count: 1 }]);

        await project.editMigration(migrationTs, (source) =>
          source.replace(
            /(\{"description":"first","sql":")DROP TABLE stray("\})/,
            '$1DROP VIEW totals$2,$1DROP TABLE stray$2',
          ),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'fails for a view that leaves the contract with the table, as the plan warned, on every database',
      onProject(async (project) => {
        await migrated(project, both);
        await project.emit({ ...dropped, views: {} });
        const { migrationTs, planned } = await project.plan('drop_orders', ...drop);
        expect(textOf(planned)).toContain(
          'So a plan that drops a table ends with a step that reads the view',
        );

        const other = ['--db', project.otherFile];
        for (const database of [[], other]) {
          const failed = failureText(await project.run('db', 'migrate', ...database));
          expect(failed).toContain('read the columns of view "totals"');
          expect(failed).toContain('no such table: main.orders');
        }
        const updated = failureText(await project.run('db', 'update', ...drop));
        expect(updated).toContain('drop the view first');
        const copy = ['--db', copyOf(project)];
        execute(copy[1] ?? '', 'DROP VIEW totals');
        await project.succeed('db', 'update', ...drop, ...copy);
        await project.succeed('db', 'verify', ...copy);

        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP VIEW totals' }, 'sqlite'),
        );
        for (const database of [[], other]) {
          await project.succeed('db', 'migrate', ...database);
          await project.succeed('db', 'verify', ...database);
        }
      }),
      timeout,
    );
  });

  describe('a view that an earlier migration of the same run created, on an empty database', () => {
    const wide: SqliteSpec = { tables: wideTables, defaults: { 'orders.region': 'north' } };
    const keep = { region: 'String' } as const;
    const KEEP = 'CREATE VIEW keep AS SELECT region FROM orders';
    const other = (project: Project) => ['--db', project.otherFile];

    it.each([
      ['beside one that stays', { keep }],
      ['with the last view', {}],
    ] as const)(
      'and that left the contract %s gets a step in the migration it blocks',
      (_what, kept) =>
        onProject(async (project) => {
          const stays = 'keep' in kept;
          await project.emit({ ...wide, views: { totals, ...kept } });
          const first = await project.plan('init');
          await project.editMigration(first.migrationTs, (source) => {
            const filled = fillSqliteView('totals', { create: CREATE_VIEW })(source);
            return stays ? fillSqliteView('keep', { create: KEEP })(filled) : filled;
          });
          await project.succeed('db', 'migrate');
          await project.emit({ ...wide, defaults: { 'orders.region': 'south' }, views: kept });
          const { migrationTs, directory } = await project.plan('other_default');

          const failed = failureText(await project.run('db', 'migrate', ...other(project)));
          expect(failed).toContain(`has applied migration "${directory}", change its migration.ts`);
          expect(failed).not.toMatch(/Drop or change view/);

          await project.editMigration(
            migrationTs,
            withSteps(
              {
                before: ['DROP VIEW "totals"', ...(stays ? ['DROP VIEW "keep"'] : [])],
                ...(stays ? { after: KEEP } : {}),
              },
              'sqlite',
            ),
          );
          for (const database of [[], other(project)]) {
            await project.succeed('db', 'migrate', ...database);
            await project.succeed('db', 'verify', ...database);
          }
        })(),
      timeout,
    );

    it(
      'and whose table a later one drops gets the steps that make it work',
      onProject(async (project) => {
        const spec: SqliteSpec = {
          tables: { ...tables, other: { note: 'String' } },
          views: { totals },
        };
        await migrated(project, spec);
        await project.emit({ ...spec, tables: { other: { note: 'String' } } });
        const { migrationTs } = await project.plan('drop_orders', '--delete', 'Orders');

        const failed = failureText(await project.run('db', 'migrate', ...other(project)));
        expect(failed).toContain('"totals": no such table: main.orders');
        expect(failed).toContain('has applied the migration that breaks it, change its');

        await project.editMigration(
          migrationTs,
          withSteps(
            {
              before: 'DROP VIEW "totals"',
              after:
                'CREATE VIEW totals AS SELECT id AS customer, cast(1 AS integer) AS count FROM other',
            },
            'sqlite',
          ),
        );
        for (const database of [[], other(project)]) {
          await project.succeed('db', 'migrate', ...database);
          await project.succeed('db', 'verify', ...database);
        }
      }),
      timeout,
    );
  });

  describe('a view that breaks although SQLite refuses nothing', () => {
    const joined = { customer: 'Int', region: 'String' } as const;
    const both: SqliteSpec = {
      tables: { orders: { customer: 'Int', region: 'String' }, other: { note: 'String' } },
      views: { joined },
    };
    const added: SqliteSpec = {
      ...both,
      tables: { ...both.tables, other: { note: 'String', region: 'String' } },
      defaults: { 'other.region': 'north' },
    };
    const JOINED =
      'CREATE VIEW joined AS SELECT customer, region FROM orders JOIN other ON other.id = orders.id';
    const QUALIFIED = JOINED.replace('region FROM', 'orders.region AS region FROM');

    it.each([
      ['external', undefined],
      ['observed', ['joined']],
    ] as const)(
      'by a new column that makes a name ambiguous fails a db update, for an %s view',
      (control, observed) =>
        onProject(async (project) => {
          const policy = observed === undefined ? {} : { observed };
          await moveByDbUpdate(project, { ...both, ...policy }, JOINED);
          await project.emit({ ...added, ...policy });

          const failed = failureText(await project.run('db', 'update'));
          expect(failed).toContain('"joined": ambiguous column name: region');
          expect(rowsOf(project.file, 'SELECT * FROM joined')).toEqual([]);

          if (control === 'observed') {
            expect(failed).toContain('Drop or change view "joined"');
            execute(project.file, 'DROP VIEW joined', QUALIFIED);
          } else {
            expect(failed).toContain('take the view out of the contract source');
            await project.emit({ ...added, views: {} });
            execute(project.file, 'DROP VIEW joined');
            await project.succeed('db', 'update');
            execute(project.file, QUALIFIED);
            await project.emit(added);
          }
          await project.succeed('db', 'update');
          await project.succeed('db', 'verify');
        })(),
      timeout,
    );

    it(
      'because a step drops the view it reads fails a migration, also for an observed view',
      onProject(async (project) => {
        const reader: SqliteSpec = {
          tables,
          views: { reader: { count: 'BigInt' } },
          observed: ['reader'],
        };
        await project.emit(reader);
        await project.plan('init');
        await project.succeed('db', 'migrate');
        execute(project.file, CREATE_VIEW, 'CREATE VIEW reader AS SELECT count FROM totals');
        await project.emit({
          ...reader,
          tables: wideTables,
          defaults: { 'orders.region': 'north' },
        });
        const { migrationTs } = await project.plan('add_region');
        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP VIEW totals' }, 'sqlite'),
        );

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain('"reader": no such table: main.totals');
        expect(failed).toContain('Drop or change view "reader"');

        execute(project.file, 'DROP VIEW reader');
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'or that a rename would break, which SQLite refuses, gives the steps that make it work',
      onProject(async (project) => {
        await project.emit(both);
        const first = await project.plan('init');
        await project.editMigration(
          first.migrationTs,
          fillSqliteView('joined', { create: JOINED }),
        );
        await project.succeed('db', 'migrate');
        await project.emit({ ...both, tables: { ...both.tables, other: { region: 'String' } } });
        const { migrationTs } = await project.plan(
          'rename_note',
          '--rename',
          'Other.note:Other.region',
        );

        const failed = failureText(await project.run('db', 'migrate'));
        expect(failed).toContain('because of view "joined": ambiguous column name: region.');
        expect(failed).toContain('add a `rawSql` step before the one that fails');

        await project.editMigration(
          migrationTs,
          withSteps({ before: 'DROP VIEW "joined"', after: QUALIFIED }, 'sqlite'),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );
  });

  describe('a model that moves', () => {
    const asTable: SqliteSpec = { tables: { ...tables, totals } };

    it(
      'from a table to a view gets its step after the table is dropped',
      onProject(async (project) => {
        await project.emit(asTable);
        await project.plan('init');
        await project.succeed('db', 'migrate');
        await project.emit(withView);

        const { migrationTs } = await project.plan('totals_view', '--delete', 'Totals');
        const [create] = statementsOfComment(readFileSync(migrationTs, 'utf-8'), SELECT);
        await project.editMigration(
          migrationTs,
          fillSqliteView('totals', { create: create ?? '' }),
        );
        await project.succeed('db', 'migrate');
        expect(stateOf(project.file).relations).toEqual({ orders: 'table', totals: 'view' });
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it(
      'from a view to a table has a first step that drops the view, and db update refuses until it is gone',
      onProject(async (project) => {
        await migrated(project, withView);
        await project.emit(asTable);
        expect(failureText(await project.run('db', 'update'))).toContain(
          'A table cannot have the name of view "totals" yet',
        );

        const copy = ['--db', copyOf(project)];
        execute(copy[1] ?? '', 'DROP VIEW totals');
        await project.succeed('db', 'update', ...copy);
        await project.succeed('db', 'verify', ...copy);

        const { migrationTs } = await project.plan('totals_table');
        const [drop] = statementsOfComment(readFileSync(migrationTs, 'utf-8'), SELECT);
        await project.editMigration(migrationTs, fillSqliteView('totals', { drop: drop ?? '' }));
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');
      }),
      timeout,
    );

    it.each(['external', 'observed'] as const)(
      'from an %s table, as 8.0 read a view, keeps the view',
      (unmanagedPolicy) =>
        onProject(async (project) => {
          execute(
            project.file,
            'CREATE TABLE orders (id integer NOT NULL PRIMARY KEY, customer integer NOT NULL)',
            CREATE_VIEW,
          );
          await project.emit({ tables, unmanagedTables: { totals }, unmanagedPolicy });
          await project.plan('init', '--from', '@empty');
          await project.emit(withView);
          await project.succeed('db', 'sign');

          await project.succeed('db', 'update');
          expect(stateOf(project.file).relations).toEqual({ orders: 'table', totals: 'view' });
          await project.succeed('db', 'verify');
        })(),
      timeout,
    );
  });

  it(
    'a view that could not be read before is what db verify reports, and a migration that it stops says how to go on',
    onProject(async (project) => {
      const both: SqliteSpec = {
        tables: { ...tables, other: { note: 'String' } },
        views: { totals },
      };
      await migrated(project, both);
      execute(project.file, 'DROP VIEW totals', CREATE_VIEW.replace('FROM orders', 'FROM gone'));
      const verified = failureText(await project.run('db', 'verify'));
      expect(verified).toContain("can't read it: no such table: main.gone");

      await project.emit({ ...both, tables: { ...tables, other: { text: 'String' } } });
      const rename = ['--rename', 'Other.note:Other.text'];
      const refused = failureText(await project.run('db', 'update', ...rename));
      expect(refused).toContain(
        "The database has the view and can't read it: no such table: main.gone.",
      );
      expect(refused).toContain('if the database has it, and run this command.');
      const byUpdate = ['--db', copyOf(project)];
      await project.emit({ tables: { ...tables, other: { text: 'String' } } });
      execute(byUpdate[1] ?? '', 'DROP VIEW totals');
      await project.succeed('db', 'update', ...rename, ...byUpdate);
      execute(byUpdate[1] ?? '', CREATE_VIEW);
      await project.emit({ ...both, tables: { ...tables, other: { text: 'String' } } });
      await project.succeed('db', 'update', ...byUpdate);
      await project.succeed('db', 'verify', ...byUpdate);

      const { migrationTs } = await project.plan('rename_note', ...rename);
      const failed = failureText(await project.run('db', 'migrate'));
      expect(failed).toContain('because of view "totals": no such table: main.gone.');

      await project.editMigration(
        migrationTs,
        withSteps({ before: 'DROP VIEW totals', after: CREATE_VIEW }, 'sqlite'),
      );
      await project.succeed('db', 'migrate');
      await project.succeed('db', 'verify');
    }),
    timeout,
  );

  it(
    'without a view in the contract, a view in the database is not mentioned, and blocks a rebuild as before',
    onProject(async (project) => {
      const spec: SqliteSpec = {
        tables: wideTables,
        defaults: { 'orders.region': 'north' },
      };
      await project.emit(spec);
      await project.succeed('db', 'update');
      execute(project.file, CREATE_VIEW);
      expect(textOf(await project.succeed('db', 'verify', '--strict'))).not.toContain('totals');

      await project.emit({ ...spec, defaults: { 'orders.region': 'south' } });
      const failed = failureText(await project.run('db', 'update'));
      expect(failed).toContain('error in view totals: no such table: main.orders');
      expect(failed).not.toContain('contract source');
    }),
    timeout,
  );
});
