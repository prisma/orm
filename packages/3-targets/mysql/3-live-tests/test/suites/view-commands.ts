/** The commands that change a database, around a view the contract declares, through the CLI: the steps `migration plan` leaves, the refusals of `db init` and `db update`, a run that breaks a view or stops half-way, and each way forward that a text names, followed to a signed database. */
import { readFileSync } from 'node:fs';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  execute,
  failureText,
  fillView,
  rowsOf,
  statementOfComment,
  stateOf,
  textOf,
  type ViewProject,
  type ViewServer,
  type ViewSpec,
  withOtherDatabase,
  withSteps,
  withViewProject,
} from '../view-project';

const INT = 'Int()';
const REGION = 'String({ length: 20 }).optional()';
const tables = { orders: { customer: INT } } as const;
const wideTables = { orders: { customer: INT, region: REGION } } as const;
const totals = { customer: INT, count: 'BigInt()' } as const;
const withoutView: ViewSpec = { tables };
const withView: ViewSpec = { tables, views: { totals } };

const SELECT = 'SELECT customer, count(*) AS count FROM orders GROUP BY customer';
const CREATE_VIEW = `CREATE OR REPLACE VIEW totals AS ${SELECT}`;
/** Reads a column that only `wideTables` has. */
const CREATE_VIEW_WITH_REGION = CREATE_VIEW.replace('GROUP', "WHERE region <> '' GROUP");
const INVALID_REFERENCES = /View '[^']+\.totals' references invalid table\(s\)/;
const STOP = 'SELECT * FROM missing';

export function describeViewCommands(server: ViewServer): void {
  const onProject = (test: (project: ViewProject) => Promise<void>) => () =>
    withViewProject(server, test);
  const steps = (added: Parameters<typeof withSteps>[1]) => withSteps(server, added);

  /** Applies the contract without its views, creates them by hand, and applies the whole contract. */
  async function moveByDbUpdate(project: ViewProject, spec: ViewSpec, ...sql: readonly string[]) {
    await project.emit({ ...spec, views: {} });
    await project.succeed('db', 'update');
    await execute(project.url, ...sql);
    await project.emit(spec);
    await project.succeed('db', 'update');
  }

  async function migrated(project: ViewProject, spec: ViewSpec, create = CREATE_VIEW) {
    await project.emit(spec);
    const first = await project.plan('init');
    await project.editMigration(first.migrationTs, fillView('totals', create));
    await project.succeed('db', 'migrate');
    return first;
  }

  async function migratesAndVerifies(project: ViewProject, ...argv: readonly string[]) {
    await project.succeed('db', 'migrate', ...argv);
    await project.succeed('db', 'verify', ...argv);
  }

  /** Makes a migration that {@link STOP} stops run through. */
  const goOn = (source: string) => source.replace(STOP, 'SELECT 1');

  describe(`${server.displayName}: commands around a view`, {
    timeout: timeouts.spinUpPpgDev,
  }, () => {
    describe('a refusal of an empty database', () => {
      it.each(['init', 'update'])('of db %s leads to migrations that build it', (command) =>
        onProject(async (project) => {
          await project.emit(withView);
          for (const dryRun of [['--dry-run'], []]) {
            const refused = failureText(await project.run('db', command, ...dryRun));
            expect(refused).toContain('The database has no view "totals".');
            expect(refused).toContain('`prisma migration plan`, with `--from @empty`');
          }

          const { migrationTs } = await project.plan('init', '--from', '@empty');
          expect(failureText(await project.run('db', 'migrate'))).toContain('placeholder');
          await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
          await migratesAndVerifies(project);
          expect(await stateOf(project.url)).toEqual({
            relations: { orders: 'table', totals: 'view' },
            signed: true,
          });
          await project.succeed('db', command);
        })(),
      );

      it(
        'leads to migrations in a project adopted with db sign too',
        onProject(async (project) => {
          await execute(
            project.url,
            'CREATE TABLE orders (id int NOT NULL PRIMARY KEY, customer int NOT NULL)',
            CREATE_VIEW,
          );
          await project.emit(withView);
          await project.succeed('db', 'sign');
          await withOtherDatabase(server, async (other) => {
            failureText(await project.run('db', 'init', ...other));
            const { migrationTs } = await project.plan('baseline', '--from', '@empty');
            await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
            await migratesAndVerifies(project, ...other);
          });
          await migratesAndVerifies(project);
        }),
      );
    });

    describe('a refusal of a database moved before, while tables change too', () => {
      const next: ViewSpec = { tables: wideTables, views: { totals } };

      it(
        'leads to an update without the view, and then one with it',
        onProject(async (project) => {
          await project.emit(withoutView);
          await project.succeed('db', 'update');
          await project.emit(next);
          expect(failureText(await project.run('db', 'update'))).toMatch(
            /take the view out of the contract source/i,
          );
          expect((await stateOf(project.url)).relations).toEqual({ orders: 'table' });

          await moveByDbUpdate(project, next, CREATE_VIEW);
          await project.succeed('db', 'verify');
        }),
      );

      it(
        'leads to a migration where db migrate changes the database',
        onProject(async (project) => {
          await project.emit(withoutView);
          await project.plan('init');
          await project.succeed('db', 'migrate');
          await project.emit(next);
          expect(failureText(await project.run('db', 'update'))).toContain(
            'If you change this database with `prisma db migrate`: run',
          );

          const { migrationTs } = await project.plan('add_totals');
          await project.editMigration(migrationTs, fillView('totals', CREATE_VIEW));
          await migratesAndVerifies(project);
        }),
      );
    });

    it(
      'a refusal when only the view differs names the type to write, and leads to either correction',
      onProject(async (project) => {
        await moveByDbUpdate(project, withView, CREATE_VIEW);
        await project.emit({ tables, views: { totals: { customer: INT, count: INT } } });
        const refused = failureText(await project.run('db', 'update'));
        expect(refused).toContain('Either give the field the type the view returns, BigInt,');
        expect(refused).toContain('Create or change each view with your own SQL');
        await project.emit(withView);
        await project.succeed('db', 'update');
        await project.succeed('db', 'verify');

        const count = 'Decimal({ precision: 21, scale: 0 })';
        await project.emit({ tables, views: { totals: { customer: INT, count } } });
        failureText(await project.run('db', 'update'));
        const cast = CREATE_VIEW.replace('count(*)', 'cast(count(*) AS decimal(21,0))');
        await execute(project.url, cast);
        await project.succeed('db', 'update');
        await project.succeed('db', 'verify');
      }),
    );

    describe('the steps of a migration', () => {
      it(
        'for a new view work on a database that has it and on an empty one, with the SQL of the comment',
        onProject(async (project) => {
          await project.emit(withoutView);
          await project.plan('init');
          await project.succeed('db', 'migrate');
          await execute(project.url, CREATE_VIEW);
          await project.emit(withView);
          const { migrationTs } = await project.plan('add_totals');
          const create = statementOfComment(readFileSync(migrationTs, 'utf-8'), SELECT);
          await project.editMigration(migrationTs, fillView('totals', create));

          await migratesAndVerifies(project);
          await withOtherDatabase(server, (other) => migratesAndVerifies(project, ...other));
        }),
      );

      it(
        'for a changed view replace it, with the SQL of the comment',
        onProject(async (project) => {
          await migrated(project, withView);
          const last = `${INT}.optional()`;
          await project.emit({ tables, views: { totals: { last, ...totals } } });
          const { migrationTs } = await project.plan('add_last');
          const source = readFileSync(migrationTs, 'utf-8');
          expect(source).toContain('column "last" of type int is new');
          const select = SELECT.replace('customer,', 'customer, max(id) AS last,');
          await project.editMigration(
            migrationTs,
            fillView('totals', statementOfComment(source, select)),
          );
          await migratesAndVerifies(project);
          expect(await rowsOf(project.url, 'SELECT last FROM totals')).toEqual([]);
        }),
      );

      it(
        'refuse a string with two statements, and run again once it holds one',
        onProject(async (project) => {
          await project.emit(withView);
          const { migrationTs } = await project.plan('init');
          const DROP = 'DROP VIEW IF EXISTS totals; ';
          await project.editMigration(migrationTs, fillView('totals', `${DROP}${CREATE_VIEW}`));
          expect(failureText(await project.run('db', 'migrate'))).toContain('SQL syntax');
          expect(await stateOf(project.url)).toEqual({
            relations: { orders: 'table' },
            signed: false,
          });

          await project.editMigration(migrationTs, (source) => source.replace(DROP, ''));
          await migratesAndVerifies(project);
        }),
      );
    });

    describe('a table or column dropped under a view, which the database allows,', () => {
      const other = { note: REGION } as const;
      const both: ViewSpec = { tables: { ...wideTables, other }, views: { totals } };
      const narrow = { ...tables, other };
      const FROM_OTHER =
        'CREATE OR REPLACE VIEW totals AS SELECT id AS customer, count(*) AS count FROM other GROUP BY id';
      const changes: readonly (readonly [string, ViewSpec['tables'] & object, string, string])[] = [
        ['a column', narrow, 'Orders.region', CREATE_VIEW],
        ['a table', { other }, 'Orders', FROM_OTHER],
      ];

      it.each(changes)(
        '%s fails a db update, and new SQL for the view settles it',
        (_what, left, gone, sql) =>
          onProject(async (project) => {
            await moveByDbUpdate(project, both, CREATE_VIEW_WITH_REGION);
            await project.emit({ ...both, tables: left });
            const failed = failureText(await project.run('db', 'update', '--delete', gone));
            expect(failed).toMatch(INVALID_REFERENCES);
            expect(failed).toContain('what this run changed stays changed');
            expect(failed).toContain('Run CREATE OR REPLACE VIEW `totals` AS SELECT ... yourself');
            failureText(await project.run('db', 'verify'));

            await execute(project.url, sql);
            await project.succeed('db', 'update');
            await project.succeed('db', 'verify');
          })(),
      );

      it.each(changes)(
        '%s fails a migration, and a step after the change settles it on every database',
        (_what, left, gone, sql) =>
          onProject(async (project) => {
            await migrated(project, both, CREATE_VIEW_WITH_REGION);
            await project.emit({ ...both, tables: left });
            const { migrationTs, directory } = await project.plan('change', '--delete', gone);
            const failed = failureText(await project.run('db', 'migrate'));
            expect(failed).toMatch(INVALID_REFERENCES);
            expect(failed).toContain(`In the migration.ts of migration "${directory}", add a`);
            expect(failureText(await project.run('db', 'migrate'))).toContain("can't read it");

            await project.editMigration(migrationTs, steps({ after: [sql] }));
            await migratesAndVerifies(project);
            await withOtherDatabase(server, (empty) => migratesAndVerifies(project, ...empty));
          })(),
      );

      it.each(changes)(
        '%s fails a migration, and SQL that the user runs settles it on this database',
        (_what, left, gone, sql) =>
          onProject(async (project) => {
            await migrated(project, both, CREATE_VIEW_WITH_REGION);
            await project.emit({ ...both, tables: left });
            await project.plan('change', '--delete', gone);
            expect(failureText(await project.run('db', 'migrate'))).toContain(
              'leave the file alone and run the SQL yourself before you run the command again',
            );

            await execute(project.url, sql);
            await migratesAndVerifies(project);
          })(),
      );

      it(
        'fails once under an observed view and says what the next run does, after which db verify warns',
        onProject(async (project) => {
          const observed = { ...both, observed: ['totals'] };
          await project.emit(observed);
          await project.plan('init');
          await project.succeed('db', 'migrate');
          await execute(project.url, CREATE_VIEW_WITH_REGION);
          await project.emit({ ...observed, tables: narrow });
          await project.plan('drop_region', '--delete', 'Orders.region');

          const failed = failureText(await project.run('db', 'migrate'));
          expect(failed).toMatch(INVALID_REFERENCES);
          expect(failed).toContain('running the command again goes on');
          await project.succeed('db', 'migrate');
          expect(textOf(await project.succeed('db', 'verify'))).toContain('database/totals');
          expect(textOf(await project.succeed('db', 'verify', '--schema-only'))).toContain(
            "can't read it",
          );

          await execute(project.url, CREATE_VIEW);
          expect(textOf(await project.succeed('db', 'verify'))).not.toContain('totals');
        }),
      );

      it(
        'makes db update warn about an observed view that an earlier run broke',
        onProject(async (project) => {
          const observed = { ...both, observed: ['totals'] };
          await moveByDbUpdate(project, observed, CREATE_VIEW_WITH_REGION);
          await project.emit({ ...observed, tables: narrow });
          failureText(await project.run('db', 'update', '--delete', 'Orders.region'));

          const second = textOf(await project.succeed('db', 'update'));
          expect(second).toContain("The database has the view and can't read it");
          expect(second).toContain('The contract marks the view observed');
        }),
      );

      it(
        'fails for a view that leaves the contract with the table, as the plan warned, on every database',
        onProject(async (project) => {
          await migrated(project, both, CREATE_VIEW_WITH_REGION);
          await project.emit({ tables: { other } });
          const { migrationTs, planned } = await project.plan('drop_orders', '--delete', 'Orders');
          expect(textOf(planned)).toContain('ends with a check that the view can still be read');

          await withOtherDatabase(server, async (empty) => {
            for (const database of [[], empty]) {
              expect(failureText(await project.run('db', 'migrate', ...database))).toContain(
                'Drop the view with DROP VIEW IF EXISTS `totals`',
              );
            }
          });
          await project.editMigration(
            migrationTs,
            steps({ before: ['DROP VIEW IF EXISTS totals'] }),
          );
          await migratesAndVerifies(project);
          await withOtherDatabase(server, (empty) => migratesAndVerifies(project, ...empty));
        }),
      );
    });

    describe('a run that stops half-way', () => {
      /** The first migration creates a view that reads `region`; the second drops the column, gives the view other SQL, and stops. */
      async function stopped(project: ViewProject) {
        await project.emit({ tables: wideTables, views: { totals } });
        const first = await project.plan('init');
        await project.editMigration(first.migrationTs, fillView('totals', CREATE_VIEW_WITH_REGION));
        await project.emit(withView);
        const second = await project.plan('drop_region', '--delete', 'Orders.region');
        await project.editMigration(second.migrationTs, steps({ after: [CREATE_VIEW, STOP] }));
        expect(failureText(await project.run('db', 'migrate'))).toContain('missing');
        expect(await stateOf(project.url)).toEqual({
          relations: { orders: 'table', totals: 'view' },
          signed: false,
        });
        await project.editMigration(second.migrationTs, goOn);
      }

      it(
        'goes on once what the first view step reads is there again',
        onProject(async (project) => {
          await stopped(project);
          const failed = failureText(await project.run('db', 'migrate'));
          expect(failed).toContain("Unknown column 'region'");
          expect(failed).toContain(
            'create again what it dropped, for which an empty column or table is enough',
          );

          await execute(project.url, 'ALTER TABLE orders ADD COLUMN region varchar(20)');
          await migratesAndVerifies(project);
        }),
      );

      it(
        'after a view became a table in the same run goes on once the table is dropped by hand',
        onProject(async (project) => {
          await project.emit(withView);
          const first = await project.plan('init');
          await project.editMigration(first.migrationTs, fillView('totals', CREATE_VIEW));
          await project.emit({ tables: { ...tables, totals } });
          const second = await project.plan('totals_table');
          await project.editMigration(second.migrationTs, (source) =>
            steps({ after: [STOP] })(fillView('totals', 'DROP VIEW IF EXISTS totals')(source)),
          );
          failureText(await project.run('db', 'migrate'));
          await project.editMigration(second.migrationTs, goOn);

          const failed = failureText(await project.run('db', 'migrate'));
          expect(failed).toContain('drop or rename what has the name of this table or view now');
          expect(failed).toContain('Dropping a table deletes its rows');
          await execute(project.url, 'DROP TABLE totals');
          await migratesAndVerifies(project);
        }),
      );

      it(
        'after a table became a view in the same run goes on once the view is dropped by hand',
        onProject(async (project) => {
          await project.emit({ tables: { ...tables, totals: { count: 'BigInt()' } } });
          await project.plan('init');
          await project.emit({
            tables: { ...tables, totals: { count: 'BigInt()', region: REGION } },
          });
          await project.plan('add_region');
          await project.emit(withView);
          const third = await project.plan('totals_view', '--delete', 'Totals');
          await project.editMigration(third.migrationTs, (source) =>
            steps({ after: [STOP] })(fillView('totals', CREATE_VIEW)(source)),
          );
          failureText(await project.run('db', 'migrate'));
          await project.editMigration(third.migrationTs, goOn);

          expect(failureText(await project.run('db', 'migrate'))).toContain(
            'drop or rename what has the name of this table or view now',
          );
          await execute(project.url, 'DROP VIEW totals');
          await migratesAndVerifies(project);
        }),
      );

      it(
        'and broke an observed view names it, because the next run says nothing',
        onProject(async (project) => {
          const observed = { observed: ['totals'] };
          await project.emit({ tables: wideTables, views: { totals }, ...observed });
          await project.plan('init');
          await project.succeed('db', 'migrate');
          await execute(project.url, CREATE_VIEW_WITH_REGION);
          await project.emit({ ...withView, ...observed });
          const second = await project.plan('drop_region', '--delete', 'Orders.region');
          await project.editMigration(second.migrationTs, steps({ after: [STOP] }));
          const failed = failureText(await project.run('db', 'migrate'));
          expect(failed).toContain('missing');
          expect(failed).toContain('This run has also broken `totals`');
          expect(failed).toContain('the next run goes on without a word about it');

          await project.editMigration(second.migrationTs, goOn);
          await project.succeed('db', 'migrate');
          await execute(project.url, CREATE_VIEW);
          await project.succeed('db', 'verify');
        }),
      );

      it(
        'works on a database that is created anew',
        onProject(async (project) => {
          await stopped(project);
          await withOtherDatabase(server, (empty) => migratesAndVerifies(project, ...empty));
        }),
      );

      it(
        'after a table became a view goes on, although the view has the name of the dropped table',
        onProject(async (project) => {
          await project.emit({ tables: { ...tables, totals } });
          await project.plan('init');
          await project.succeed('db', 'migrate');
          await project.emit(withView);
          const { migrationTs } = await project.plan('totals_view', '--delete', 'Totals');
          await project.editMigration(migrationTs, (source) =>
            steps({ after: [STOP] })(
              fillView('totals', statementOfComment(source, SELECT))(source),
            ),
          );
          failureText(await project.run('db', 'migrate'));
          expect((await stateOf(project.url)).relations).toEqual({
            orders: 'table',
            totals: 'view',
          });

          await project.editMigration(migrationTs, goOn);
          await migratesAndVerifies(project);
        }),
      );

      it(
        'after a view became a table goes on, and keeps the rows of the table',
        onProject(async (project) => {
          await migrated(project, withView);
          await project.emit({ tables: { ...tables, totals } });
          expect(failureText(await project.run('db', 'update'))).toContain(
            'A table cannot have the name of view `totals` yet',
          );
          const { migrationTs } = await project.plan('totals_table');
          await project.editMigration(migrationTs, (source) =>
            steps({ after: ['INSERT IGNORE INTO totals VALUES (1, 1, 1)', STOP] })(
              fillView('totals', statementOfComment(source, SELECT))(source),
            ),
          );
          failureText(await project.run('db', 'migrate'));

          await project.editMigration(migrationTs, goOn);
          await migratesAndVerifies(project);
          expect(await rowsOf(project.url, 'SELECT id FROM totals')).toEqual([{ id: 1 }]);
        }),
      );
    });

    it(
      'a step that should drop a view and does not stops before the table is created',
      onProject(async (project) => {
        await migrated(project, withView);
        await project.emit({ tables: { ...tables, totals } });
        const { migrationTs } = await project.plan('totals_table');
        await project.editMigration(migrationTs, fillView('totals', 'SELECT 1'));
        expect(failureText(await project.run('db', 'migrate'))).toContain(
          'verify view `totals` is gone, so that a table can have its name',
        );
        await execute(project.url, 'DROP VIEW totals');
        await migratesAndVerifies(project);
      }),
    );

    it.each(['external', 'observed'] as const)(
      'a model declared as an %s table, as 8.0 read a view, becomes a view and nothing is dropped',
      (unmanagedPolicy) =>
        onProject(async (project) => {
          await execute(
            project.url,
            'CREATE TABLE orders (id int NOT NULL PRIMARY KEY, customer int NOT NULL)',
            CREATE_VIEW,
          );
          await project.emit({ tables, unmanagedTables: { totals }, unmanagedPolicy });
          await project.plan('init', '--from', '@empty');
          await project.emit(withView);
          await project.succeed('db', 'sign');
          await project.succeed('db', 'update');
          await project.succeed('db', 'verify');
          expect((await stateOf(project.url)).relations).toEqual({
            orders: 'table',
            totals: 'view',
          });
        })(),
    );

    it(
      'signing is refused until the view can be read',
      onProject(async (project) => {
        await execute(
          project.url,
          'CREATE TABLE orders (id int NOT NULL PRIMARY KEY, customer int NOT NULL, region varchar(20))',
          CREATE_VIEW_WITH_REGION,
          'ALTER TABLE orders DROP COLUMN region',
        );
        await project.emit(withView);
        expect(failureText(await project.run('db', 'sign'))).toContain("can't read it");
        expect((await stateOf(project.url)).signed).toBe(false);

        await execute(project.url, CREATE_VIEW);
        await project.succeed('db', 'sign');
      }),
    );

    it(
      'as the docs say, a migration of its own changes only the SQL of a view, and a step removes the view',
      onProject(async (project) => {
        const { directory } = await migrated(project, withView);
        await execute(project.url, 'INSERT INTO orders VALUES (1, 1), (2, 2)');
        const sqlOnly = await project.newMigration('first_customer_only', directory);
        const replaced = CREATE_VIEW.replace('GROUP', 'WHERE customer = 1 GROUP');
        await project.editMigration(sqlOnly, (source) =>
          source
            .replace(
              'import type',
              `import { rawSql } from '${server.facade}/migration';\nimport type`,
            )
            .replace(
              /return \[\s*\];/,
              () => `return [rawSql({
              id: 'first-customer-only',
              label: 'Count the first customer only',
              operationClass: 'data',
              invariantId: 'first-customer-only',
              target: { id: '${server.targetId}' },
              precheck: [],
              execute: [{ description: 'Replace the view', sql: ${JSON.stringify(replaced)} }],
              postcheck: [],
            })];`,
            ),
        );
        const ref = ['migration', 'ref'];
        await project.succeed(...ref, 'set', 'production', directory);
        await project.succeed(...ref, 'invariant', 'add', 'production', 'first-customer-only');
        await project.succeed('db', 'migrate', '--to', 'production');
        expect(await rowsOf(project.url, 'SELECT customer FROM totals')).toEqual([{ customer: 1 }]);

        await project.emit(withoutView);
        const removed = await project.plan('remove_totals', '--from', directory);
        expect(textOf(removed.planned)).toContain('View `totals` is no longer in the contract');
        await project.editMigration(
          removed.migrationTs,
          steps({ before: ['DROP VIEW IF EXISTS totals'] }),
        );
        await migratesAndVerifies(project);
        expect((await stateOf(project.url)).relations).toEqual({ orders: 'table' });
      }),
    );
  });
}
