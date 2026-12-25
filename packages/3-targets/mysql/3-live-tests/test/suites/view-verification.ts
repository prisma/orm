/** Verifying a contract's views against a real server: each difference, the field type its message names, what counts as a match, and a server that doesn't let Prisma look. */
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import {
  execute,
  failureText,
  rowsOf,
  textOf,
  type ViewProject,
  type ViewServer,
  withViewProject,
} from '../view-project';

const ITEM = `CREATE TABLE item (
  id int NOT NULL PRIMARY KEY, name varchar(191) NOT NULL, code char(4), note text, price decimal(10,2), wide decimal(65,30),
  flag tinyint(1), at datetime(3), day date, doc json, state enum('open','done'), tags set('a','b'), size double, small smallint, big bigint unsigned
) DEFAULT CHARSET = utf8mb4`;

/** What a view selects, the field type that matches it, and one that doesn't. */
const TYPES: readonly (readonly [select: string, fits: string, differs: string])[] = [
  ['id', 'Int()', 'BigInt()'],
  ['count(*)', 'BigInt()', 'Int()'],
  ['id + 1', 'BigInt()', 'Int()'],
  ['sum(id)', 'Decimal({ precision: 32, scale: 0 })', 'BigInt()'],
  ['sum(price)', 'Decimal({ precision: 32, scale: 2 })', 'Decimal()'],
  ['max(price)', 'Decimal({ precision: 10, scale: 2 })', 'Float()'],
  ['max(wide)', 'Decimal()', 'String()'],
  ['sum(size)', 'Float()', 'Int()'],
  ['name', 'String()', 'String({ length: 20 })'],
  ["concat(name, '!')", 'String({ length: 192 })', 'String()'],
  ['note', "String({ storage: 'text' })", 'String()'],
  ['max(flag)', 'Boolean()', 'Int()'],
  ['max(at)', 'DateTime()', 'Date()'],
  ['cast(at AS datetime)', 'DatetimeJsDate()', 'String()'],
  ['date(at)', 'Date()', 'DateTime()'],
  ['code', 'Raw(sql`char(4)`)', 'String()'],
  ['small', 'Raw(sql`smallint`)', 'Int()'],
  ['big', 'Raw(sql`bigint unsigned`)', 'BigInt()'],
];

/** A type call as the message, which writes the Prisma schema's form, has it. */
const written = (type: string) =>
  type
    .replace('()', '')
    .replace(/\(\{ (.*) \}\)/, '($1)')
    .replace("'text'", 'text');

export function describeViewVerification(server: ViewServer): void {
  const onItems = (test: (project: ViewProject) => Promise<void>) => () =>
    withViewProject(server, async (project) => {
      await execute(project.url, ITEM);
      await test(project);
    });
  const declare = (project: ViewProject, type: string, control?: 'observed') =>
    project.emit({
      views: { v: { c: type } },
      ...(control === undefined ? {} : { observed: ['v'] }),
    });
  const createView = (project: ViewProject, select: string) =>
    execute(project.url, `CREATE OR REPLACE VIEW v AS SELECT ${select} AS c FROM item`);
  const verify = (project: ViewProject) => project.run('db', 'verify', '--schema-only');
  const verified = (project: ViewProject) => project.succeed('db', 'verify', '--schema-only');

  describe(`${server.displayName}: verifying a view`, {
    timeout: timeouts.spinUpPpgDev,
  }, () => {
    it.each(TYPES)(
      '%s matches %s, which the message names where the field is %s',
      (select, fits, differs) =>
        onItems(async (project) => {
          await createView(project, `${select}`);
          await declare(project, differs);
          expect(failureText(await verify(project))).toContain(
            `Either give the field the type the view returns, ${written(fits)}, which can change the values your code gets`,
          );
          await declare(project, fits);
          await verified(project);
        })(),
    );

    it(
      'matches an enum with the members that the message names, in their order',
      onItems(async (project) => {
        await createView(project, 'state');
        await declare(project, 'enum:done,open');
        expect(failureText(await verify(project))).toContain(
          "an enum with the members 'open','done', in this order",
        );
        await declare(project, 'enum:open,done');
        await verified(project);
      }),
    );

    it(
      'names no field type for a set, which none can state, and matches it cast to text',
      onItems(async (project) => {
        await createView(project, 'tags');
        await declare(project, 'String({ length: 3 })');
        const refused = failureText(await verify(project));
        expect(refused).toContain('No field type states what the view returns');
        expect(refused).not.toContain('Raw(');
        await createView(project, 'cast(tags AS char(3))');
        await verified(project);
      }),
    );

    it(
      'matches a decimal and a date of any size where the field states none',
      onItems(async (project) => {
        await declare(project, 'NumericBigNumber()');
        for (const select of ['sum(price)', 'max(wide)', 'avg(wide)', 'sum(id)']) {
          await createView(project, select);
          await verified(project);
        }
        await declare(project, 'DatetimeJsDate()');
        for (const select of ['at', 'now()', 'now(6)', 'date_add(at, INTERVAL 1 DAY)']) {
          await createView(project, select);
          await verified(project);
        }
      }),
    );

    it.each([
      'flag',
      'id > 1',
      'max(id > 1)',
      'EXISTS (SELECT 1 FROM item)',
      'coalesce(flag, false)',
      'NOT flag',
      'price IS NULL',
      'if(id > 1, true, false)',
    ])('matches a Boolean with the computed %s', (select) =>
      onItems(async (project) => {
        await declare(project, 'Boolean()');
        await createView(project, select);
        await verified(project);
      })(),
    );

    it.each(['name', 'price', 'sum(id)', 'big'])('does not match a Boolean with %s', (select) =>
      onItems(async (project) => {
        await declare(project, 'Boolean()');
        await createView(project, select);
        failureText(await verify(project));
      })(),
    );

    it.each(['doc', "json_object('a', id)", "json_extract(doc, '$.a')", 'json_arrayagg(id)'])(
      'matches a Json with %s',
      (select) =>
        onItems(async (project) => {
          await declare(project, 'Json()');
          await createView(project, select);
          await verified(project);
        })(),
    );

    it.each([
      ['a missing view', 'DROP VIEW IF EXISTS v', 'The database has no view "v"'],
      ['a table in its place', 'CREATE TABLE v (c int)', 'under the name "v": table'],
      ['a missing column', 'CREATE VIEW v AS SELECT 1 AS other', 'The view has no column "c"'],
      [
        "a view that can't be read",
        'CREATE VIEW v AS SELECT id AS c FROM item; ALTER TABLE item DROP COLUMN id, ADD COLUMN x int',
        "can't read it: View '",
      ],
    ])('finds %s, and only warns for an observed view', (_what, sql, message) =>
      onItems(async (project) => {
        await execute(project.url, ...sql.split('; '));
        await declare(project, 'Int()');
        expect(failureText(await verify(project))).toContain(message);
        failureText(await project.run('db', 'sign'));

        await declare(project, 'Int()', 'observed');
        expect(textOf(await verified(project))).toContain(message);
        await project.succeed('db', 'sign');
      })(),
    );

    it(
      'does not mention an undeclared view, or a further column of a declared one',
      onItems(async (project) => {
        await execute(
          project.url,
          'CREATE VIEW stray AS SELECT id FROM item',
          'CREATE VIEW v AS SELECT id AS c, name FROM item',
        );
        await declare(project, 'Int()');
        const text = textOf(await verified(project));
        expect(text).not.toContain('stray');
        expect(text).not.toContain('warnings');
      }),
    );

    it(
      'finds a view whose definer is gone, which the catalog shows as healthy',
      onItems(async (project) => {
        const user = `gone_${Date.now().toString(36)}`;
        await execute(
          project.url,
          `CREATE USER ${user}`,
          `CREATE DEFINER = ${user} VIEW v AS SELECT id AS c FROM item`,
          `DROP USER ${user}`,
        );
        await declare(project, 'Int()');
        expect(failureText(await verify(project))).toContain(
          `The user specified as a definer ('${user}'@'%') does not exist`,
        );
      }),
    );

    it(
      'reads a view whose name and columns need quoting',
      onItems(async (project) => {
        await execute(project.url, 'CREATE VIEW `it\'s a \\\\ "v" ?` AS SELECT id AS c FROM item');
        const [view] = await rowsOf(
          project.url,
          'SELECT TABLE_NAME AS name FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE()',
        );
        const name = JSON.stringify(String(view?.['name'])).slice(1, -1).replaceAll("'", "\\'");
        await project.emit({ views: { [name]: { c: 'Int()' } } });
        await verified(project);
      }),
    );

    it(
      'fails, and does not sign, where the user may not read the view, and says what to grant',
      onItems(async (project) => {
        await createView(project, 'id');
        await declare(project, 'Int()');
        await project.succeed('db', 'sign');
        const user = `low_${Date.now().toString(36)}`;
        const url = new URL(project.url);
        const database = url.pathname.slice(1);
        await execute(
          project.url,
          `CREATE USER ${user} IDENTIFIED BY 'low'`,
          `GRANT SHOW VIEW ON \`${database}\`.* TO ${user}`,
          ...['prisma_signatures', 'prisma_config', 'prisma_ledger', 'item'].map(
            (table) => `GRANT SELECT ON \`${database}\`.\`${table}\` TO ${user}`,
          ),
        );
        url.username = user;
        url.password = 'low';
        try {
          const refused = failureText(
            await project.run('db', 'verify', '--schema-only', '--db', url.toString()),
          );
          expect(refused).toContain("Prisma can't tell whether it works: SELECT command denied");
          expect(refused).toContain('the right to SELECT from the view');
          expect(refused).not.toContain('drop the view');

          const updated = failureText(await project.run('db', 'update', '--db', url.toString()));
          expect(updated).toContain('the right to SELECT from the view');
          expect(updated).not.toContain('Create or change');

          await execute(project.url, `GRANT SELECT ON \`${database}\`.* TO ${user}`);
          await project.succeed('db', 'verify', '--schema-only', '--db', url.toString());
        } finally {
          await execute(project.url, `DROP USER ${user}`);
        }
      }),
    );
  });
}
