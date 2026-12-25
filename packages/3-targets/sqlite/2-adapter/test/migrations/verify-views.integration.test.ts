/** Verifying a contract's views against a real SQLite database: each difference, what counts as none, and the notice about columns whose type SQLite doesn't report. */
import { type ControlPolicy, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { SqlStorage, type StorageColumn, StorageView } from '@internal/sql-contract/types';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  contract as baseContract,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  type TestDatabase,
} from './fixtures/runner-fixtures';

type Columns = Readonly<Record<string, StorageColumn>>;

const column = (dataType: string, codecId: string): StorageColumn => ({
  many: false,
  dataType,
  codecId,
  nullable: false,
});
const integer = column('sqlite/integer', 'sqlite/integer@1');
const real = column('sqlite/real', 'sqlite/real@1');
const text = column('sqlite/text', 'sqlite/text@1');
const blob = column('sqlite/blob', 'sqlite/blob@1');
const datetime = column('sqlite/datetime', 'sqlite/datetime@1');
const decimal = column('sqlite/decimal', 'sqlite/decimal@1');
const json = column('sqlite/json', 'sqlite/json@1');
const boolean = column('sqlite/boolean', 'sqlite/boolean@1');
const raw = (sql: string): StorageColumn => ({
  ...column('sql/raw', 'sql/raw@1'),
  typeParams: { sql },
});

let database: TestDatabase;

beforeEach(async () => {
  database = await createTestDatabase({ prismaTables: false });
  database.driver.db.exec(`
    CREATE TABLE item (id integer PRIMARY KEY NOT NULL, name text NOT NULL, size real NOT NULL, data blob NOT NULL, old DATETIME);
  `);
});

afterEach(() => database.cleanup());

function contractWith(
  columns: Columns,
  control: 'external' | 'observed' = 'external',
  defaultControlPolicy?: ControlPolicy,
) {
  return {
    ...baseContract,
    ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
    storage: new SqlStorage({
      storageHash: baseContract.storage.storageHash,
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: { table: {}, view: { totals: new StorageView({ columns, control }) } },
        }),
      },
    }),
  };
}

async function verify(contract: ReturnType<typeof contractWith>, strict = false) {
  const schema = await familyInstance.introspect({ driver: database.driver, contract });
  const result = familyInstance.verifySchema({
    contract,
    schema,
    strict,
    frameworkComponents,
  });
  const found = (issues: typeof result.schema.issues) =>
    issues.map(({ path, explanation }) => [path.slice(1).join('/'), explanation?.text]);
  return {
    ok: result.ok,
    issues: found(result.schema.issues),
    warnings: found(result.schema.warnings?.issues ?? []),
  };
}

const createView = (select: string) => database.driver.db.exec(`CREATE VIEW totals AS ${select}`);

const CLEAN = { ok: true, issues: [], warnings: [] };

it('finds nothing where each declared column has its type', async () => {
  createView('SELECT id, name, size, data, 1 AS extra FROM item');

  expect(await verify(contractWith({ id: integer, name: text, size: real, data: blob }))).toEqual(
    CLEAN,
  );
});

describe('a difference', () => {
  it.each([
    ['a missing view', undefined],
    ['a table in its place', 'CREATE TABLE totals (id integer)'],
    ['an index in its place', 'CREATE INDEX totals ON item (name)'],
    ['a view whose name has other letters', 'CREATE VIEW Totals AS SELECT id FROM item'],
    ["a view that can't be read", 'CREATE VIEW totals AS SELECT id FROM gone'],
    ['a missing column', 'CREATE VIEW totals AS SELECT name FROM item'],
    ['a column of another type', 'CREATE VIEW totals AS SELECT name AS id FROM item'],
    ['a cast to another type', 'CREATE VIEW totals AS SELECT cast(size AS real) AS id FROM item'],
    ['a type no data type claims', 'CREATE VIEW totals AS SELECT old AS id FROM item'],
  ])('is found for %s, and is a warning for an observed view', async (_what, sql) => {
    if (sql !== undefined) database.driver.db.exec(sql);

    const external = await verify(contractWith({ id: integer }, 'external', 'observed'));
    expect(external).toMatchObject({ ok: false, warnings: [] });
    expect(external.issues).toMatchSnapshot();

    expect(await verify(contractWith({ id: integer }, 'observed', 'external'))).toEqual({
      ok: true,
      issues: [],
      warnings: external.issues,
    });
  });
});

describe('the cast that a type difference names', () => {
  it.each([
    ['integer', integer, 'integer'],
    ['real', real, 'real'],
    ['text', text, 'text'],
    ['boolean', boolean, 'integer'],
  ])('makes a column declared as %s verify', async (_what, declared, cast) => {
    createView('SELECT old AS c FROM item');
    const contract = contractWith({ c: declared });
    const { issues } = await verify(contract);
    expect(issues[0]?.[1]).toContain(`for example with a cast: cast(<expression> as ${cast})`);

    database.driver.db.exec('DROP VIEW totals');
    createView(`SELECT cast(old AS ${cast}) AS c FROM item`);
    expect(await verify(contract)).toEqual(CLEAN);
  });
});

it.each([
  ['a DateTime', datetime],
  ['a Json', json],
])('lets %s take the values as they are, for a column of another type', async (_what, declared) => {
  createView('SELECT old AS c FROM item');
  const { issues } = await verify(contractWith({ c: declared }));
  expect(issues[0]?.[1]).toContain('write +<column> in the view');
  expect(issues[0]?.[1]).not.toContain('cast(');

  database.driver.db.exec('DROP VIEW totals');
  createView('SELECT +old AS c FROM item');
  expect(await verify(contractWith({ c: declared }))).toEqual(CLEAN);
});

it('tells the author of a Decimal to declare a total as a Float', async () => {
  createView('SELECT cast(sum(size) AS real) AS c FROM item');
  const { issues } = await verify(contractWith({ c: decimal }));

  expect(issues[0]?.[1]).toContain('such as Float');
  expect(issues[0]?.[1]).toContain('a total or another calculation has to be a Float');
});

describe('a column whose type SQLite does not report', () => {
  it('gives a Decimal advice of its own, and a DateTime and a Json none', async () => {
    createView('SELECT sum(size) AS total, max(old) AS last, max(name) AS doc FROM item');
    const columns = { total: decimal, last: datetime, doc: json };

    expect(await verify(contractWith(columns))).toMatchInlineSnapshot(`
      {
        "issues": [],
        "ok": true,
        "warnings": [
          [
            "totals",
            "SQLite reports no type for "total", so Prisma checked only that it exists. For "total": SQLite calculates with floating-point numbers, so a total or another calculation has to be a Float, with cast(<expression> as real). One that the table stores as a number, as in a DECIMAL column, is a Float too. Only where the view passes on unchanged a Decimal that is stored as text, write cast(<expression> as text).",
          ],
        ],
      }
    `);
  });

  it("is not mentioned for an observed view, whose SQL is somebody else's", async () => {
    createView('SELECT count(*) AS n FROM item');

    expect(await verify(contractWith({ n: integer }, 'observed'))).toEqual(CLEAN);
  });

  it('passes with one warning for the view, which names the cast that settles each', async () => {
    createView(
      'SELECT count(*) AS n, max(name) AS last, sum(size) AS total, id FROM item GROUP BY id',
    );
    const contract = contractWith({ n: integer, last: text, total: real, id: integer });

    for (const strict of [false, true]) {
      const { ok, issues, warnings } = await verify(contract, strict);
      expect({ ok, issues: issues.filter(([path]) => path?.startsWith('totals')) }).toEqual({
        ok: !strict,
        issues: [],
      });
      expect(warnings).toMatchInlineSnapshot(`
        [
          [
            "totals",
            "SQLite reports no type for "n", "last", "total", so Prisma checked only that they exist. To have their types checked, cast in the view's SQL what already gives such values, because a cast converts others: cast(<expression> as integer) for "n", cast(<expression> as text) for "last", cast(<expression> as real) for "total".",
          ],
        ]
      `);
    }

    database.driver.db.exec('DROP VIEW totals');
    createView(
      'SELECT cast(count(*) AS integer) AS n, cast(max(name) AS text) AS last, cast(sum(size) AS real) AS total, id FROM item GROUP BY id',
    );
    expect(await verify(contract)).toEqual(CLEAN);
  });

  it('gives no warning where no cast settles it', async () => {
    createView('SELECT max(old) AS c FROM item');

    expect(await verify(contractWith({ c: raw('datetime') }))).toEqual(CLEAN);
  });

  it.each([
    ['of a UNION of two types', 'SELECT id AS c FROM item UNION ALL SELECT name FROM item'],
    ['of a table-valued function', "SELECT value AS c FROM json_each('[1]')"],
    ['cast to a type SQLite does not know', 'SELECT cast(name AS json) AS c FROM item'],
  ])('is one %s', async (_what, select) => {
    createView(select);

    expect(await verify(contractWith({ c: text }))).toMatchObject({
      ok: true,
      issues: [],
      warnings: [['totals', expect.stringContaining('cast(<expression> as text) for "c"')]],
    });
  });

  it('is not one that is a blob where the contract declares one', async () => {
    createView('SELECT data AS c FROM item');

    expect(await verify(contractWith({ c: blob }))).toEqual(CLEAN);
  });
});

it('says nothing about nullability, or about a view that nobody declared', async () => {
  createView('SELECT old AS c FROM item');
  database.driver.db.exec('CREATE VIEW stray AS SELECT id FROM gone');

  expect(await verify(contractWith({ c: raw('DATETIME') }))).toEqual(CLEAN);
});
