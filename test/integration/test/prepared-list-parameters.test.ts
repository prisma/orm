import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { timeouts, withPushedContractRuntime } from './sql-orm-client/integration-helpers';

const Company = model('Company', {
  fields: {
    id: field.column({ codecId: 'pg/int8@1' }).id(),
    name: field.column({ codecId: 'pg/text@1' }),
    code: field.column({ codecId: 'pg/char@1', typeParams: { length: 3 } } as const),
    flags: field.column({ codecId: 'pg/bit@1', typeParams: { length: 3 } } as const),
    codes: field
      .column({ codecId: 'pg/char@1', typeParams: { length: 3 } } as const)
      .many()
      .optional(),
    tags: field.column({ codecId: 'pg/text@1' }).many().optional(),
  },
}).sql({ table: 'company' });

const Employee = model('Employee', {
  fields: {
    id: field.column({ codecId: 'pg/int8@1' }).id(),
    companyId: field.column({ codecId: 'pg/int8@1' }),
  },
  relations: {
    company: rel.belongsTo(Company, { from: 'companyId', to: 'id' }).sql({ fk: {} }),
  },
}).sql({ table: 'employee' });

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    Company: Company.relations({ employees: rel.hasMany(Employee, { by: 'companyId' }) }),
    Employee,
  },
});

const beyondDoublePrecision = 9007199254740993n;

async function withCompanies(
  fn: (db: ReturnType<typeof postgres<typeof contract>>, statements: string[]) => Promise<void>,
): Promise<void> {
  await withPushedContractRuntime(contract, async (_runtime, connectionString) => {
    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(
        `insert into company (id, name, code, flags, tags) values
          (1, 'Acme', 'abc', B'101', '{red,blue}'),
          (2, 'Globex', 'de', B'011', '{green}'),
          ($1, 'Initech', 'xyz', B'110', '{}')`,
        [beyondDoublePrecision.toString()],
      );
      await client.query(
        'insert into employee (id, "companyId") values (10, 1), (20, 2), (30, $1)',
        [beyondDoublePrecision.toString()],
      );
    } finally {
      await client.end();
    }
    const statements: string[] = [];
    const db = postgres({
      contract,
      url: connectionString,
      verifyContractSignature: false,
      middleware: [
        {
          name: 'record',
          beforeEncode(plan) {
            statements.push(plan.sql);
          },
        },
      ],
    });
    try {
      await fn(db, statements);
    } finally {
      await db.close();
    }
  });
}

const intList = { codecId: 'pg/int8@1', many: { elementNullable: false } } as const;

describe('a prepared list parameter on PostgreSQL', () => {
  it(
    'returns the rows in the list for every length, from one statement',
    async () => {
      await withCompanies(async (db, statements) => {
        const runtime = await db.connect();
        const byIds = await db.prepare({ ids: intList }, (p) =>
          db.sql.public.company
            .select('id', 'name')
            .where((f, fns) => fns.in(f.id, p.ids))
            .orderBy('id')
            .build(),
        );

        expect(byIds.sql).toBe(
          'SELECT "id" AS "id", "name" AS "name" FROM "public"."company" WHERE ("company"."id" = ANY($1::int8[])) ORDER BY "id" ASC',
        );
        expect(await byIds.query(runtime, { ids: [] })).toEqual([]);
        expect(await byIds.query(runtime, { ids: [2n] })).toEqual([{ id: 2n, name: 'Globex' }]);
        expect(await byIds.query(runtime, { ids: [1n, 2n, beyondDoublePrecision, 4n] })).toEqual([
          { id: 1n, name: 'Acme' },
          { id: 2n, name: 'Globex' },
          { id: beyondDoublePrecision, name: 'Initech' },
        ]);
        expect(new Set(statements)).toEqual(new Set([byIds.sql]));
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'returns the rows not in the list with notIn, and every row for an empty list',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const notIds = await db.prepare({ ids: intList }, (p) =>
          db.sql.public.company
            .select('id')
            .where((f, fns) => fns.notIn(f.id, p.ids))
            .orderBy('id')
            .build(),
        );

        expect(notIds.sql).toContain(
          'SELECT "id" AS "id" FROM "public"."company" WHERE ("company"."id" <> ALL($1::int8[])) ORDER BY "id" ASC',
        );
        expect(await notIds.query(runtime, { ids: [] })).toEqual([
          { id: 1n },
          { id: 2n },
          { id: beyondDoublePrecision },
        ]);
        expect(await notIds.query(runtime, { ids: [1n, beyondDoublePrecision] })).toEqual([
          { id: 2n },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'matches whole char(n) and bit(n) values',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const byCode = await db.prepare(
          {
            codes: {
              codecId: 'pg/char@1',
              typeParams: { length: 3 },
              many: { elementNullable: false },
            },
          },
          (p) =>
            db.sql.public.company
              .select('id')
              .where((f, fns) => fns.in(f.code, p.codes))
              .orderBy('id')
              .build(),
        );
        const byFlags = await db.prepare(
          {
            flags: {
              codecId: 'pg/bit@1',
              typeParams: { length: 3 },
              many: { elementNullable: false },
            },
          },
          (p) =>
            db.sql.public.company
              .select('id')
              .where((f, fns) => fns.in(f.flags, p.flags))
              .orderBy('id')
              .build(),
        );

        expect(byCode.sql).toContain('= ANY($1::bpchar[])');
        expect(byFlags.sql).toContain('= ANY($1::varbit[])');
        expect(await byCode.query(runtime, { codes: ['abc', 'de'] })).toEqual([
          { id: 1n },
          { id: 2n },
        ]);
        expect(await byCode.query(runtime, { codes: ['a'] })).toEqual([]);
        expect(await byFlags.query(runtime, { flags: ['101', '110'] })).toEqual([
          { id: 1n },
          { id: beyondDoublePrecision },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'tests a value for membership in a list column',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const tagged = await db.prepare({ tag: 'pg/text@1' }, (p) =>
          db.sql.public.company
            .select('id')
            .where((f, fns) => fns.in(p.tag, f.tags))
            .orderBy('id')
            .build(),
        );

        expect(tagged.sql).toContain(
          'SELECT "id" AS "id" FROM "public"."company" WHERE ($1 = ANY("company"."tags")) ORDER BY "id" ASC',
        );
        expect(await tagged.query(runtime, { tag: 'blue' })).toEqual([{ id: 1n }]);
        expect(await tagged.query(runtime, { tag: 'purple' })).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'tests a value for membership in a list column of an outer-joined table',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const tagged = await db.prepare({ tag: 'pg/text@1' }, (p) =>
          db.sql.public.employee
            .outerLeftJoin(db.sql.public.company, (f, fns) =>
              fns.eq(f.employee.companyId, f.company.id),
            )
            .select((f) => ({ id: f.employee.id }))
            .where((f, fns) => fns.in(p.tag, f.company.tags))
            .orderBy((f) => f.employee.id)
            .build(),
        );

        expect(tagged.sql).toContain(
          'SELECT "employee"."id" AS "id" FROM "public"."employee" LEFT JOIN "public"."company" ON ("employee"."companyId" = "company"."id") WHERE ($1 = ANY("company"."tags")) ORDER BY "employee"."id" ASC',
        );
        expect(await tagged.query(runtime, { tag: 'blue' })).toEqual([{ id: 10n }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'binds a list parameter interpolated into raw SQL as one array',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const raw = await db.prepare({ ids: intList }, (p) =>
          db.raw.sql`SELECT name FROM company WHERE id = ANY(${p.ids}) ORDER BY id`
            .returnsRow({ name: 'pg/text@1' })
            .build(),
        );

        expect(raw.sql).toBe('SELECT name FROM company WHERE id = ANY($1::int8[]) ORDER BY id');
        expect(await raw.query(runtime, { ids: [2n, beyondDoublePrecision] })).toEqual([
          { name: 'Globex' },
          { name: 'Initech' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'refuses a value that is not an array when the statement runs',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const byIds = await db.prepare({ ids: intList }, (p) =>
          db.sql.public.company
            .select('id')
            .where((f, fns) => fns.in(f.id, p.ids))
            .build(),
        );

        await expect(
          byIds.query(runtime, { ids: 1n as unknown as readonly bigint[] }).toArray(),
        ).rejects.toMatchObject({ code: 'RUNTIME.ENCODE_FAILED' });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'writes whole char(n) values to a char(n) list column',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        await runtime.execute(
          db.sql.public.company
            .update({ codes: ['abc', 'de'] })
            .where((f, fns) => fns.eq(f.id, 1n))
            .build(),
        );

        const stored = await runtime.query(
          db.raw.sql`SELECT codes::text AS codes FROM company WHERE id = 1`
            .returnsRow({ codes: 'pg/text@1' })
            .build(),
        );
        expect(stored).toEqual([{ codes: '{abc,"de "}' }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'filters ORM rows with in and notIn through prepared.all and prepared.first, from one statement each',
    async () => {
      await withCompanies(async (db, statements) => {
        const runtime = await db.connect();
        const all = await db.prepare({ ids: intList }, (p) =>
          db.orm.public.Company.where((c) => c.id.in(p.ids))
            .orderBy((c) => c.id.asc())
            .select('id')
            .prepared.all(),
        );
        const first = await db.prepare({ ids: intList }, (p) =>
          db.orm.public.Company.where((c) => c.id.notIn(p.ids))
            .orderBy((c) => c.id.asc())
            .select('id')
            .prepared.first(),
        );

        expect(await all.query(runtime, { ids: [] })).toEqual([]);
        expect(await all.query(runtime, { ids: [2n] })).toEqual([{ id: 2n }]);
        expect(await all.query(runtime, { ids: [1n, beyondDoublePrecision, 7n] })).toEqual([
          { id: 1n },
          { id: beyondDoublePrecision },
        ]);
        expect(await first.query(runtime, { ids: [] })).toEqual({ id: 1n });
        expect(await first.query(runtime, { ids: [1n] })).toEqual({ id: 2n });
        expect(await first.query(runtime, { ids: [1n, 2n, beyondDoublePrecision] })).toBeNull();
        expect(new Set(statements).size).toBe(2);
        expect([...new Set(statements)]).toEqual([
          expect.stringContaining('= ANY($1::int8[])'),
          expect.stringContaining('<> ALL($1::int8[])'),
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'filters ORM rows by a list parameter inside a relation filter',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const withEmployees = await db.prepare({ ids: intList }, (p) =>
          db.orm.public.Company.where((c) => c.employees.some((e) => e.id.in(p.ids)))
            .orderBy((c) => c.id.asc())
            .select('id')
            .prepared.all(),
        );

        expect(await withEmployees.query(runtime, { ids: [20n, 30n] })).toEqual([
          { id: 2n },
          { id: beyondDoublePrecision },
        ]);
        expect(await withEmployees.query(runtime, { ids: [] })).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'compares a list column with an array in eq and ne',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const equal = db.sql.public.company
          .select('id')
          .where((f, fns) => fns.eq(f.tags, ['red', 'blue']))
          .build();
        const unequal = db.sql.public.company
          .select('id')
          .where((f, fns) => fns.ne(f.tags, ['green']))
          .orderBy('id')
          .build();

        expect(db.toSql(equal).sql).toContain(
          'SELECT "id" AS "id" FROM "public"."company" WHERE ("company"."tags" = $1::text[])',
        );
        expect(await runtime.query(equal)).toEqual([{ id: 1n }]);
        expect(await runtime.query(unequal)).toEqual([{ id: 1n }, { id: beyondDoublePrecision }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'matches no row with in or notIn when a nullable list parameter is null',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const maybeIds = { ...intList, nullable: true } as const;
        const inIds = await db.prepare({ ids: maybeIds }, (p) =>
          db.sql.public.company
            .select('id')
            .where((f, fns) => fns.in(f.id, p.ids))
            .build(),
        );
        const notInIds = await db.prepare({ ids: maybeIds }, (p) =>
          db.sql.public.company
            .select('id')
            .where((f, fns) => fns.notIn(f.id, p.ids))
            .build(),
        );

        expect(await inIds.query(runtime, { ids: null })).toEqual([]);
        expect(await notInIds.query(runtime, { ids: null })).toEqual([]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'refuses in the ORM a list parameter whose elements may be null, and one inside a fixed list',
    async () => {
      await withCompanies(async (db) => {
        const withNulls = { codecId: 'pg/int8@1', many: { elementNullable: true } } as const;
        await expect(
          db.prepare({ ids: withNulls }, (p) =>
            db.orm.public.Company.where((c) => c.id.notIn(p.ids as never))
              .select('id')
              .prepared.all(),
          ),
        ).rejects.toMatchObject({
          code: 'ORM.FILTER_UNSUPPORTED',
          meta: { op: 'notIn', parameter: 'ids' },
        });
        await expect(
          db.prepare({ ids: intList }, (p) =>
            db.orm.public.Company.where((c) => c.id.in([p.ids as never]))
              .select('id')
              .prepared.all(),
          ),
        ).rejects.toMatchObject({
          code: 'ORM.FILTER_UNSUPPORTED',
          meta: { op: 'in', parameter: 'ids' },
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'writes a list parameter to a list column through an update callback',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        const setTags = await db.prepare(
          { id: 'pg/int8@1', tags: { codecId: 'pg/text@1', many: { elementNullable: false } } },
          (p) =>
            db.sql.public.company
              .update(() => ({ tags: p.tags }))
              .where((f, fns) => fns.eq(f.id, p.id))
              .build(),
        );

        expect(setTags.sql).toContain('SET "tags" = $1::text[]');
        await setTags.query(runtime, { id: 2n, tags: ['teal', 'navy'] });
        const stored = await runtime.query(
          db.raw.sql`SELECT tags::text AS tags FROM company WHERE id = 2`
            .returnsRow({ tags: 'pg/text@1' })
            .build(),
        );
        expect(stored).toEqual([{ tags: '{teal,navy}' }]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'writes a raw SQL expression declared as a list to a list column',
    async () => {
      await withCompanies(async (db) => {
        const runtime = await db.connect();
        await runtime.query(
          db.sql.public.company
            .update((f, fns) => ({
              tags: fns.raw`array_append(${f.tags}, 'x')`.returns({
                codecId: 'pg/text@1',
                many: { elementNullable: false },
              }),
            }))
            .where((f, fns) => fns.eq(f.id, 2n))
            .build(),
        );
        const stored = await runtime.query(
          db.raw.sql`SELECT tags::text AS tags FROM company WHERE id = 2`
            .returnsRow({ tags: 'pg/text@1' })
            .build(),
        );
        expect(stored).toEqual([{ tags: '{green,x}' }]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
