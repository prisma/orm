/**
 * `db verify` compares the views a contract declares with the database's: that each exists, is a view, and has the declared columns with the declared types. The catalogue decides here, so every test reads a real one.
 */
import {
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { VerifyDatabaseSchemaResult } from '@internal/framework-components/control';
import { APP_SPACE_ID, issueOutcome } from '@internal/framework-components/control';
import {
  SqlStorage,
  type StorageViewColumnInput,
  type StorageViewInput,
} from '@internal/sql-contract/types';
import type { SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import {
  PostgresDatabaseSchemaNode,
  postgresCreateNamespace,
} from '@internal/target-postgres/types';
import { applicationDomainOf } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  controlAdapter,
  createDriver,
  createTestDatabase,
  familyInstance,
  frameworkComponents,
  type PostgresControlDriver,
  postgresTargetDescriptor,
  resetDatabase,
  testTimeout,
} from './fixtures/runner-fixtures';

const int4 = { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false } as const;
const int8 = { dataType: 'pg/int8', codecId: 'pg/int8@1', nullable: false } as const;
const text = { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false } as const;
const numeric = { dataType: 'pg/numeric', codecId: 'pg/numeric@1', nullable: false } as const;
const timestamptz = {
  dataType: 'pg/timestamptz',
  codecId: 'pg/timestamptz-string@1',
  nullable: false,
} as const;
const raw = (sql: string) =>
  ({
    dataType: 'sql/raw',
    codecId: 'sql/raw@1',
    nullable: false,
    typeParams: { sql },
  }) as const;

const orderTable = {
  columns: { id: int4, customer: int4, price: numeric },
  primaryKey: { columns: ['id'] },
  uniques: [],
  indexes: [],
  foreignKeys: [],
};

type Views = Readonly<Record<string, StorageViewInput>>;

function contractOf(
  namespaces: Readonly<Record<string, { readonly tables?: object; readonly views: Views }>>,
): Contract<SqlStorage> {
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('verify-views'),
    storage: new SqlStorage({
      storageHash: coreHash('verify-views'),
      namespaces: Object.fromEntries(
        Object.entries(namespaces).map(([id, { tables, views }]) => [
          id,
          postgresCreateNamespace({ id, entries: { table: { ...tables }, view: views } }),
        ]),
      ),
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

const totalsOf = (
  columns: Readonly<Record<string, StorageViewColumnInput>>,
  control: StorageViewInput['control'] = 'external',
): Contract<SqlStorage> =>
  contractOf({
    public: { tables: { order: orderTable }, views: { totals: { columns, control } } },
  });

const TOTALS_SQL =
  'select customer, count(*) as orders, sum(price) as spent from "order" group by customer';

const findings = (issues: VerifyDatabaseSchemaResult['schema']['issues']) =>
  issues.map((issue) => ({
    outcome: issueOutcome(issue),
    path: issue.path.join('/'),
    explanation: issue.explanation?.text,
  }));

describe('db verify of the views a contract declares', {
  concurrent: false,
  timeout: testTimeout,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    await database?.close();
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
    await driver.query('drop schema if exists reports cascade');
    await driver.query(
      'create table "order" (id int4 primary key, customer int4 not null, price numeric not null)',
    );
  }, testTimeout);

  afterEach(async () => {
    await driver?.close();
  }, testTimeout);

  async function verify(
    contract: Contract<SqlStorage>,
    options: { readonly strict?: boolean } = {},
  ) {
    const schema = await familyInstance.introspect({ driver, contract });
    const result = familyInstance.verifySchema({
      contract,
      schema,
      strict: options.strict ?? false,
      frameworkComponents,
    });
    return {
      issues: findings(result.schema.issues),
      warnings: findings(result.schema.warnings?.issues ?? []),
    };
  }

  const clean = { issues: [], warnings: [] };

  describe.each(['view', 'materialized view'])('a %s', (kind) => {
    const createTotals = (sql = TOTALS_SQL) => driver.query(`create ${kind} totals as ${sql}`);

    it('with the declared columns verifies clean, whatever its nullability, extra columns and parameters', async () => {
      await createTotals(
        'select customer, count(*) as orders, sum(price)::numeric(12,4) as spent, max(id) as last from "order" group by customer',
      );
      const contract = totalsOf({ customer: int4, orders: int8, spent: numeric });
      expect(await verify(contract)).toEqual(clean);
      expect(await verify(contract, { strict: true })).toEqual(clean);
    });

    it('that is missing is one finding', async () => {
      expect(await verify(totalsOf({ customer: int4, orders: int8 }))).toEqual({
        issues: [
          {
            outcome: 'not-found',
            path: 'database/public/totals',
            explanation:
              'The database has no view "totals". Create it with your own SQL, or remove it from the contract. `db update` doesn\'t create views.',
          },
        ],
        warnings: [],
      });
    });

    it('without a declared column names the column', async () => {
      await createTotals('select customer from "order"');
      expect(await verify(totalsOf({ customer: int4, orders: int8 }))).toEqual({
        issues: [
          {
            outcome: 'not-found',
            path: 'database/public/totals/column:orders',
            explanation:
              'The view has no column "orders". Add the column to the view\'s SQL, or remove it from the contract. `db update` doesn\'t change views.',
          },
        ],
        warnings: [],
      });
    });

    it('with a column of another type names the type it has and both ways to settle it', async () => {
      await createTotals();
      expect(await verify(totalsOf({ orders: int4 }))).toEqual({
        issues: [
          {
            outcome: 'not-equal',
            path: 'database/public/totals/column:orders',
            explanation:
              'The contract column is "int4" and the database column is "bigint". Either give the field the type the view returns, BigInt, which can change the values your code gets, or change the view\'s SQL to return the declared type, for example with a cast: (<expression>)::int4. `db update` doesn\'t change views.',
          },
        ],
        warnings: [],
      });
    });

    it('verifies clean after either edit the finding names', async () => {
      await createTotals();
      expect(await verify(totalsOf({ orders: int8 }))).toEqual(clean);
      await driver.query(`drop ${kind} totals`);
      await createTotals('select count(*)::integer as orders from "order"');
      expect(await verify(totalsOf({ orders: int4 }))).toEqual(clean);
    });

    it('compares the parameters the author states', async () => {
      await createTotals('select price::numeric(12,4) as spent from "order"');
      const spent = { ...numeric, typeParams: { precision: 10, scale: 2 } };
      expect(await verify(totalsOf({ spent }))).toEqual({
        issues: [
          {
            outcome: 'not-equal',
            path: 'database/public/totals/column:spent',
            explanation: expect.stringContaining(
              'The contract column is "numeric(10,2)" and the database column is "numeric(12,4)".',
            ),
          },
        ],
        warnings: [],
      });
      expect(
        await verify(totalsOf({ spent: { ...numeric, typeParams: { precision: 12, scale: 4 } } })),
      ).toEqual(clean);
    });

    it('under observed gives warnings for the same findings', async () => {
      expect(await verify(totalsOf({ orders: int4 }, 'observed'))).toMatchObject({
        issues: [],
        warnings: [{ outcome: 'not-found', path: 'database/public/totals' }],
      });
      await createTotals();
      expect(await verify(totalsOf({ orders: int4, gone: text }, 'observed'))).toMatchObject({
        issues: [],
        warnings: [
          { outcome: 'not-equal', path: 'database/public/totals/column:orders' },
          { outcome: 'not-found', path: 'database/public/totals/column:gone' },
        ],
      });
    });

    it("keeps its own policy under the contract's default", async () => {
      await createTotals();
      const observed = totalsOf({ orders: int4, gone: text }, 'observed');
      expect(await verify({ ...observed, defaultControlPolicy: 'external' })).toMatchObject({
        issues: [],
        warnings: [{ outcome: 'not-equal' }, { outcome: 'not-found' }],
      });
      const external = totalsOf({ orders: int4 }, 'external');
      expect(await verify({ ...external, defaultControlPolicy: 'observed' })).toMatchObject({
        issues: [{ outcome: 'not-equal' }],
        warnings: [],
      });
    });

    it('that the contract does not declare is not mentioned, even under strict', async () => {
      await createTotals();
      const contract = contractOf({ public: { tables: { order: orderTable }, views: {} } });
      expect(await verify(contract, { strict: true })).toEqual(clean);
    });

    it('that another contract space declares is not mentioned', async () => {
      await createTotals();
      const schema = await familyInstance.introspect({
        driver,
        contract: totalsOf({ orders: int8 }),
      });
      const result = familyInstance.verifySchema({
        contract: contractOf({ public: { tables: { order: orderTable }, views: {} } }),
        schema,
        strict: true,
        frameworkComponents,
      });
      expect(result.schema.issues).toEqual([]);
    });

    it('in a schema of its own is compared, and nothing else there is', async () => {
      const contract = contractOf({
        public: { tables: { order: orderTable }, views: {} },
        reports: { views: { totals: { columns: { orders: int4 }, control: 'external' } } },
      });
      expect(await verify(contract, { strict: true })).toMatchObject({
        issues: [{ outcome: 'not-found', path: 'database/reports/totals' }],
      });
      await driver.query('create schema reports');
      await driver.query('create table reports.other (id int4)');
      await driver.query("create type reports.mood as enum ('happy')");
      await driver.query(`create ${kind} reports.totals as ${TOTALS_SQL}`);
      expect(await verify(contract, { strict: true })).toMatchObject({
        issues: [{ outcome: 'not-equal', path: 'database/reports/totals/column:orders' }],
      });
    });
  });

  it('gives a warning, and no failure, for an observed view whose schema is missing', async () => {
    const contract = contractOf({
      public: { tables: { order: orderTable }, views: {} },
      reports: { views: { totals: { columns: { orders: int4 }, control: 'observed' } } },
    });
    expect(await verify(contract)).toMatchObject({
      issues: [],
      warnings: [{ outcome: 'not-found', path: 'database/reports/totals' }],
    });
  });

  it.each([
    ['table', 'create table totals (customer int4)'],
    ['partitioned table', 'create table totals (customer int4) partition by list (customer)'],
    ['sequence', 'create sequence totals'],
    ['composite type', 'create type totals as (customer int4)'],
    ['index', 'create index totals on "order" (customer)'],
    [
      'foreign table',
      `drop foreign data wrapper if exists nowhere cascade;
       create foreign data wrapper nowhere;
       create server nowhere foreign data wrapper nowhere;
       create foreign table totals (customer int4) server nowhere`,
    ],
  ])('says that a %s stands in the place of the view', async (occupiedBy, sql) => {
    await driver.query(sql);
    expect(await verify(totalsOf({ customer: int4, orders: int8 }))).toEqual({
      issues: [
        {
          outcome: 'not-equal',
          path: 'database/public/totals',
          explanation: `The contract declares a view, but the database has this under the name "totals": ${occupiedBy}. Drop or rename that, and create the view with your own SQL. \`db update\` doesn't create views.`,
        },
      ],
      warnings: [],
    });
  });

  it('takes a view whose name differs in letter case for another view', async () => {
    await driver.query(`create view totals as ${TOTALS_SQL}`);
    const contract = contractOf({
      public: {
        tables: { order: orderTable },
        views: { Totals: { columns: { orders: int8 }, control: 'external' } },
      },
    });
    expect(await verify(contract)).toMatchObject({
      issues: [{ outcome: 'not-found', path: 'database/public/Totals' }],
    });
  });

  describe('the edits a type mismatch names', () => {
    const textList = { ...text, many: { elementNullable: true } } as const;

    const adviceOf = async (sql: string, column: StorageViewColumnInput) => {
      await driver.query(`create view totals as select ${sql} as value`);
      const { issues } = await verify(totalsOf({ value: column }));
      return issues[0]?.explanation?.split('. Either ')[1];
    };

    it.each([
      ["date_trunc('month', now())", text, 'DateTime(precision: 6)', 'DateTime @db.Timestamptz(6)'],
      [
        "'a'::varchar(255)",
        text,
        'String(storage: varchar, length: 255)',
        'String @db.VarChar(255)',
      ],
      ['1::numeric(12,4) + 1', int4, 'Decimal', undefined],
      ['1::numeric(12,4)', int4, 'Decimal(precision: 12, scale: 4)', 'Decimal @db.Decimal(12, 4)'],
      ['count(*) + 1', int4, 'BigInt', undefined],
      ["'(1,2)'::point", text, 'Raw(sql`point`)', 'Unsupported("point")'],
      ['array[1]', textList, 'Int[]', undefined],
    ] as const)(
      '%s: the cast it names makes the view match',
      async (sql, column, prisma8, prisma7) => {
        const types =
          prisma7 === undefined
            ? prisma8
            : `${prisma8} in a Prisma 8 schema or ${prisma7} in a Prisma 7 schema`;
        const cast =
          column === textList ? 'text[]' : column.codecId === 'pg/text@1' ? 'text' : 'int4';
        expect(await adviceOf(sql, column)).toBe(
          `give the field the type the view returns, ${types}, which can change the values your code gets, or change the view's SQL to return the declared type, for example with a cast: (<expression>)::${cast}. \`db update\` doesn't change views.`,
        );
        await driver.query('drop view totals');
        await driver.query(`create view totals as select (${sql})::${cast} as value`);
        expect(await verify(totalsOf({ value: column }))).toEqual(clean);
      },
    );

    it.each([
      ['array[1]', int4, 'Int[]', 'int4'],
      ["'a'::text", textList, 'String', 'text[]'],
    ] as const)(
      '%s: names no cast between a list and a single value',
      async (sql, column, type, declared) => {
        expect(await adviceOf(sql, column)).toBe(
          `give the field the type the view returns, ${type}, which can change the values your code gets, or change the view's SQL to return the declared type, ${declared}. \`db update\` doesn't change views.`,
        );
      },
    );

    it('names the enum of an enum column, and casts to a declared one', async () => {
      await driver.query("create type mood as enum ('happy', 'sad')");
      await driver.query(
        `create view totals as select 'happy'::mood as value, 'sad'::text as other`,
      );
      const enumColumn = {
        dataType: 'pg/enum',
        codecId: 'pg/enum@1',
        nullable: false,
        typeParams: { typeName: 'mood' },
      } as const;
      expect(await verify(totalsOf({ value: enumColumn }))).toEqual(clean);
      const { issues } = await verify(totalsOf({ value: text, other: enumColumn }));
      expect(issues.map((issue) => issue.explanation)).toEqual([
        expect.stringContaining(
          'pg.enum(...) of the native_enum that maps to mood in a Prisma 8 schema or the enum that maps to mood in a Prisma 7 schema',
        ),
        expect.stringContaining('(<expression>)::"mood".'),
      ]);
    });
  });

  describe('a type that loses its length in an expression', () => {
    const char = { dataType: 'pg/char', codecId: 'pg/char@1', nullable: false } as const;
    const bit = { dataType: 'pg/bit', codecId: 'pg/bit@1', nullable: false } as const;
    const list = { many: { elementNullable: true } } as const;
    const length = (digits: number) => ({ typeParams: { length: digits } });

    beforeEach(async () => {
      await driver.query('create table code (c char(3), b bit(3))');
      await driver.query(`create view totals as
        select max(c) as max_c, coalesce(c, 'x') as coalesced, c::char(3) as cast_c,
          array_agg(c) as list_c, b | b as either_b, array_agg(b | b) as list_b, b as plain_b
        from code group by c, b`);
    });

    it('matches a field without a length, whatever length the view returns', async () => {
      const declared = {
        max_c: char,
        coalesced: char,
        cast_c: char,
        list_c: { ...char, ...list },
        either_b: bit,
        list_b: { ...bit, ...list },
        plain_b: bit,
      };
      expect(await verify(totalsOf(declared))).toEqual(clean);
    });

    it('matches a stated length only where the view returns that length', async () => {
      const declared = {
        cast_c: { ...char, ...length(3) },
        plain_b: { ...bit, ...length(3) },
        max_c: { ...char, ...length(3) },
        coalesced: { ...char, ...length(1) },
        list_c: { ...char, ...list, ...length(3) },
        either_b: { ...bit, ...length(1) },
      };
      const { issues } = await verify(totalsOf(declared));
      expect(issues.map(({ outcome, path }) => [outcome, path.split(':')[1]])).toEqual([
        ['not-equal', 'max_c'],
        ['not-equal', 'coalesced'],
        ['not-equal', 'list_c'],
        ['not-equal', 'either_b'],
      ]);
      expect(issues[0]?.explanation).toBe(
        'The contract column is "character(3)" and the database column is "bpchar". Either give the field the type the view returns, Char in a Prisma 8 schema or String @db.Char in a Prisma 7 schema, which can change the values your code gets, or change the view\'s SQL to return the declared type, for example with a cast: (<expression>)::character(3). `db update` doesn\'t change views.',
      );
    });

    it('is never cast to a length the author did not state, which would cut the values', async () => {
      const contract = contractOf({
        public: {
          tables: { order: orderTable },
          views: {
            texts: {
              columns: { c: char, list_c: { ...char, ...list }, b: bit },
              control: 'external',
            },
          },
        },
      });
      await driver.query(
        "create view texts as select 'abc'::text as c, array['abc'::text] as list_c, '101'::text as b",
      );
      const { issues } = await verify(contract);
      expect(issues.map(({ explanation }) => explanation)).toEqual(
        [
          ['character', 'text', 'String', 'bpchar'],
          ['character[]', 'text[]', 'String[]', 'bpchar[]'],
          ['bit', 'text', 'String', 'bit(<length>)'],
        ].map(
          ([contract, live, field, cast]) =>
            `The contract column is "${contract}" and the database column is "${live}". Either give the field the type the view returns, ${field}, which can change the values your code gets, or change the view's SQL to return the declared type, for example with a cast: (<expression>)::${cast}. \`db update\` doesn't change views.`,
        ),
      );
      await driver.query('drop view texts');
      await driver.query(
        "create view texts as select ('abc'::text)::bpchar as c, (array['abc'::text])::bpchar[] as list_c, ('101'::text)::bit(3) as b",
      );
      expect(await verify(contract)).toEqual(clean);
      const { rows } = await driver.query('select c, b::text as b from texts');
      expect(rows).toEqual([{ c: 'abc', b: '101' }]);
    });
  });

  it('compares a column of a domain by its name, as on a table', async () => {
    await driver.query('create domain posint as int4 check (value > 0)');
    await driver.query('create view totals as select 1::posint as value');
    expect(await verify(totalsOf({ value: raw('posint') }))).toEqual(clean);
    const { issues } = await verify(totalsOf({ value: int4 }));
    expect(issues).toMatchObject([
      {
        outcome: 'not-equal',
        explanation: expect.stringContaining(
          'the database column is "posint", which no data type in the configured stack declares. Either give the field the type the view returns, Raw(sql`posint`) in a Prisma 8 schema or Unsupported("posint") in a Prisma 7 schema',
        ),
      },
    ]);
  });

  it('compares an enum of the schema the view is in, and names no Prisma 7 type for one of another', async () => {
    await driver.query('create schema reports');
    await driver.query("create type reports.mood as enum ('happy', 'sad')");
    await driver.query("create view reports.totals as select 'happy'::reports.mood as value");
    await driver.query("create view totals as select 'happy'::reports.mood as value");
    const mood = {
      dataType: 'pg/enum',
      codecId: 'pg/enum@1',
      nullable: false,
      typeParams: { typeName: 'reports.mood' },
    } as const;
    const view = (column: StorageViewColumnInput) =>
      ({ totals: { columns: { value: column }, control: 'external' } }) as const;
    const inBoth = (column: StorageViewColumnInput) =>
      contractOf({
        public: { tables: { order: orderTable }, views: view(column) },
        reports: { views: view(column) },
      });
    expect(await verify(inBoth(mood))).toEqual(clean);
    const { issues } = await verify(inBoth(text));
    expect(issues).toMatchObject([
      {
        path: 'database/public/totals/column:value',
        explanation: expect.stringContaining(
          "of the native_enum that maps to reports.mood in a Prisma 8 schema (a Prisma 7 schema can't use an enum of another schema than the view's), which can change",
        ),
      },
      {
        path: 'database/reports/totals/column:value',
        explanation: expect.stringContaining(
          'or the enum that maps to reports.mood in a Prisma 7 schema',
        ),
      },
    ]);
  });

  it('compares a raw type by its text, and its parameters only when the author states them', async () => {
    await driver.query('create view totals as select 1::numeric(12,4) as value');
    expect(await verify(totalsOf({ value: raw('numeric') }))).toEqual(clean);
    expect(await verify(totalsOf({ value: raw('numeric(12,4)') }))).toEqual(clean);
    expect(await verify(totalsOf({ value: raw('numeric(10,2)') }))).toMatchObject({
      issues: [
        {
          outcome: 'not-equal',
          path: 'database/public/totals/column:value',
          explanation: expect.stringContaining(
            'The contract column is "numeric(10,2)" and the database column is "numeric(12,4)".',
          ),
        },
      ],
    });
    expect(await verify(totalsOf({ value: raw('text') }))).toMatchObject({
      issues: [
        {
          explanation: expect.stringContaining(
            'The contract column is "text" and the database column is "numeric(12,4)".',
          ),
        },
      ],
    });
  });

  it('states a precision for a timestamp only where the author does', async () => {
    await driver.query('create view totals as select now()::timestamptz(3) as value');
    expect(await verify(totalsOf({ value: timestamptz }))).toEqual(clean);
    expect(
      await verify(totalsOf({ value: { ...timestamptz, typeParams: { precision: 6 } } })),
    ).toMatchObject({ issues: [{ outcome: 'not-equal' }] });
  });

  it('takes a column without a precision for one of precision 6, as on a table', async () => {
    await driver.query("create view totals as select date_trunc('month', now()) as value");
    const precision = (digits: number) =>
      totalsOf({ value: { ...timestamptz, typeParams: { precision: digits } } });
    expect(await verify(precision(6))).toEqual(clean);
    expect(await verify(precision(3))).toMatchObject({ issues: [{ outcome: 'not-equal' }] });
  });

  it('sees a view the connection has no privilege on', async () => {
    await driver.query(`create view totals as ${TOTALS_SQL}`);
    await driver.query('drop role if exists verifier');
    await driver.query('create role verifier');
    await driver.query('grant usage on schema public to verifier');
    await driver.query('grant select on "order" to verifier');
    await driver.query('set role verifier');
    try {
      expect(await verify(totalsOf({ orders: int8 }))).toEqual(clean);
    } finally {
      await driver.query('reset role');
      await driver.query('drop owned by verifier');
      await driver.query('drop role verifier');
    }
  });

  describe('what other commands read and plan', () => {
    const withoutView = contractOf({ public: { tables: { order: orderTable }, views: {} } });
    const withView = totalsOf({ customer: int4, orders: int8 });

    async function plan(input: {
      readonly from: Contract<SqlStorage> | null;
      readonly to: Contract<SqlStorage>;
      readonly schema: SqlSchemaIRNode;
    }) {
      const result = postgresTargetDescriptor.createPlanner(controlAdapter).plan({
        contract: input.to,
        schema: input.schema,
        policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
        fromContract: input.from,
        origin: null,
        statements: [],
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
      if (result.kind !== 'success') {
        return result.conflicts.map(({ location }) => `refused for ${location?.entityName}`);
      }
      const operations = await Promise.allSettled(result.plan.operations);
      return operations.map((operation) =>
        operation.status === 'fulfilled' ? operation.value.id : 'a step to fill in',
      );
    }

    it('reads no view without a contract, as contract infer and db schema do', async () => {
      await driver.query(`create view totals as ${TOTALS_SQL}`);
      await driver.query(`create materialized view totals_now as ${TOTALS_SQL}`);
      const schema = await familyInstance.introspect({ driver });
      PostgresDatabaseSchemaNode.assert(schema);
      expect(schema.namespaces['public']?.views).toBeUndefined();
      expect(Object.keys(schema.namespaces['public']?.tables ?? {})).toEqual(['order']);
    });

    it.each([
      ['stays declared and matches', withView, withView, [], []],
      ['is added to the contract', withoutView, withView, ['a step to fill in'], []],
      ['leaves the contract', withView, withoutView, [], []],
      [
        'changes a column type',
        withView,
        totalsOf({ customer: int4, orders: int4 }),
        ['a step to fill in'],
        ['refused for totals'],
      ],
      ['was never declared', withoutView, withoutView, [], []],
    ])('never plans DDL for a view that %s', async (_, from, to, fromContract, fromDatabase) => {
      const offline = postgresTargetDescriptor.migrations.contractToSchema(
        from,
        frameworkComponents,
      );
      if (!(offline instanceof PostgresDatabaseSchemaNode)) throw new Error('not a schema tree');
      expect(await plan({ from, to, schema: offline })).toEqual(fromContract);
      await driver.query(`create view totals as ${TOTALS_SQL}`);
      const merged = totalsOf({ customer: int4, orders: int8 });
      const live = await familyInstance.introspect({ driver, contract: merged });
      expect(await plan({ from, to, schema: live })).toEqual(fromDatabase);
    });

    it.each([
      ['external', ['refused for totals'], ['refused for totals']],
      ['observed', ['dropTable.other'], ['dropTable.other', 'dropTable.totals']],
    ] as const)(
      'does not drop an undeclared table under the name of an %s view, unless the table was declared before',
      async (control, undeclared, declaredBefore) => {
        await driver.query('create table totals (orders int8 primary key)');
        await driver.query('create table other (id int4 primary key)');
        const to = totalsOf({ orders: int8 }, control);
        const live = await familyInstance.introspect({ driver, contract: to });
        expect(await plan({ from: null, to, schema: live })).toEqual(undeclared);
        const before = contractOf({
          public: {
            tables: {
              order: orderTable,
              totals: {
                columns: { orders: int8 },
                primaryKey: { columns: ['orders'] },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              },
            },
            views: {},
          },
        });
        expect([...(await plan({ from: before, to, schema: live }))].sort()).toEqual(
          declaredBefore,
        );
      },
    );

    it('drops an undeclared table with the name of a view when it is in a schema the contract no longer declares', async () => {
      await driver.query('create schema reports');
      await driver.query('create table reports.totals (id int4 primary key)');
      await driver.query('create table reports.declared (id int4 primary key)');
      await driver.query(`create view totals as ${TOTALS_SQL}`);
      const views: Views = { totals: { columns: { orders: int8 }, control: 'external' } };
      const unbound = { tables: { order: orderTable }, views };
      const builderPublic = { tables: {}, views: {} };
      const to = contractOf({ public: builderPublic, [UNBOUND_NAMESPACE_ID]: unbound });
      const from = contractOf({
        public: builderPublic,
        [UNBOUND_NAMESPACE_ID]: unbound,
        reports: {
          tables: {
            declared: {
              columns: { id: int4 },
              primaryKey: { columns: ['id'] },
              uniques: [],
              indexes: [],
              foreignKeys: [],
            },
          },
          views: {},
        },
      });
      const live = await familyInstance.introspect({ driver, contract: from });
      expect(await plan({ from, to, schema: live })).toEqual(
        expect.arrayContaining(['dropTable.declared', 'dropTable.totals']),
      );
    });

    it('refuses a database that lacks a declared view', async () => {
      const live = await familyInstance.introspect({ driver, contract: withView });
      expect(await plan({ from: null, to: withView, schema: live })).toEqual([
        'refused for totals',
      ]);
    });
  });
});
