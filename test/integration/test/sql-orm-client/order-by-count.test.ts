// Where the contract has no index for the related rows, an order by their count joins grouped counts instead of running a correlated subquery for each row. Each call here runs both ways on the same rows, and has to give the same result. A middleware with `beforeEncode` keeps the subquery.

import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import {
  defineContract,
  field,
  model,
  postgres15,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import {
  AndExpr,
  BinaryExpr,
  ColumnRef,
  LiteralExpr,
  type NullCheckExpr,
  type SelectAst,
} from '@internal/sql-relational-core/ast';
import type { SqlMiddleware } from '@internal/sql-runtime';
import { createDevDatabase, type DevDatabase, timeouts } from '@repo/test-utils';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const TeamBase = model('Team', {
  fields: {
    tenant: field.column(int4Column),
    id: field.column(int4Column),
    name: field.column(textColumn),
    region: field.column(textColumn).optional(),
  },
}).attributes(({ fields, constraints }) => ({ id: constraints.id([fields.tenant, fields.id]) }));
const MemberBase = model('Member', {
  fields: {
    id: field.column(int4Column).id(),
    tenant: field.column(int4Column).optional(),
    teamId: field.column(int4Column).optional().column('team_id'),
    managerId: field.column(int4Column).optional().column('manager_id'),
    weight: field.column(int4Column),
  },
});
const Skill = model('Skill', {
  fields: { id: field.column(int4Column).id(), name: field.column(textColumn) },
}).sql({ table: 'skills' });
const MemberSkill = model('MemberSkill', {
  fields: {
    id: field.column(int4Column).id(),
    memberId: field.column(int4Column).column('member_id'),
    skillId: field.column(int4Column).column('skill_id'),
  },
}).sql({ table: 'member_skills' });
const Member = MemberBase.relations({
  reports: rel.hasMany(() => MemberBase, { by: 'managerId' }),
  skills: rel.manyToMany(() => Skill, {
    through: () => MemberSkill,
    from: 'memberId',
    to: 'skillId',
  }),
}).sql({ table: 'members' });
const Team = TeamBase.relations({
  members: rel.hasMany(() => Member, { by: ['tenant', 'teamId'] }),
}).sql({ table: 'teams' });

// The database compares the key of `Label` without regard to case, and that of `Use` with it.
const LabelBase = model('Label', { fields: { code: field.column(textColumn).id() } });
const Use = model('Use', {
  fields: { id: field.column(int4Column).id(), code: field.column(textColumn) },
}).sql({ table: 'uses' });
const Label = LabelBase.relations({ uses: rel.hasMany(() => Use, { by: 'code' }) }).sql({
  table: 'labels',
});

const contract = defineContract({
  requiredCapabilities: [...postgres15, ...postgresDriver],
  models: { Team, Member, Skill, MemberSkill, Label, Use },
});

const seed = `
  create table teams (tenant int4, id int4, name text not null, region text, primary key (tenant, id));
  create table members (id int4 primary key, tenant int4, team_id int4, manager_id int4, weight int4 not null);
  create table skills (id int4 primary key, name text not null);
  create collation ignoring_case (provider = icu, locale = 'und-u-ks-level2', deterministic = false);
  create table labels (code text collate ignoring_case primary key);
  create table uses (id int4 primary key, code text not null);
  insert into labels values ('a'), ('b'), ('c');
  insert into uses values (1, 'a'), (2, 'A'), (3, 'b'), (4, 'A');
  create table member_skills (id int4 primary key, member_id int4 not null, skill_id int4 not null);
  insert into teams select t, i, 'team ' || i % 3, case when i % 4 = 0 then null else 'region ' || i % 2 end
    from generate_series(1, 2) t, generate_series(1, 8) i;
  insert into members select i, case when i % 11 = 0 then null else 1 + i % 2 end, case when i % 7 = 0 then null else 1 + (i * i) % 6 end,
    case when i % 5 = 0 then null else 1 + i % 9 end, i % 10 from generate_series(1, 60) i;
  insert into skills select i, 'skill ' || i from generate_series(1, 3) i;
  insert into member_skills select i, 1 + (i * i) % 20, 1 + i % 3 from generate_series(1, 50) i;
`;

function clientOf(url: string, middleware: readonly SqlMiddleware[]) {
  return postgres({ contract, url, verifyContractSignature: false, middleware: [...middleware] });
}

type Client_ = ReturnType<typeof clientOf>;
type Orm = Client_['orm']['public'];

const byMembers = (teams: Orm['Team']) =>
  teams.orderBy([(t) => t.members.count().desc(), (t) => t.tenant.asc(), (t) => t.id.asc()]);

const calls: Record<string, (db: Client_, orm: Orm) => PromiseLike<unknown>> = {
  'all rows by a key of two columns': (_, orm) => byMembers(orm.Team).all(),
  ascending: (_, orm) =>
    orm.Team.orderBy([
      (t) => t.members.count().asc(),
      (t) => t.tenant.desc(),
      (t) => t.id.asc(),
    ]).all(),
  'a page of filtered rows': (_, orm) =>
    byMembers(orm.Team.where((t) => t.name.neq('team 1')))
      .limit(4)
      .offset(2)
      .all(),
  'a column that is null in some rows': (_, orm) =>
    byMembers(orm.Team.where((t) => t.region.isNull())).all(),
  'a filter that keeps nothing': (_, orm) => byMembers(orm.Team.where({ name: 'none' })).all(),
  'a filter by the same relation': (_, orm) =>
    byMembers(orm.Team.where((t) => t.members.some((m) => m.weight.gt(8)))).all(),
  'a condition in the count, and nulls placed': (_, orm) =>
    orm.Team.where({ tenant: 1 })
      .orderBy([
        (t) => t.region.asc({ nulls: 'first' }),
        (t) => t.members.count((m) => m.weight.gt(5)).desc({ nulls: 'last' }),
        (t) => t.id.asc(),
      ])
      .all(),
  'a relation of a model to itself, and two counts': (_, orm) =>
    orm.Member.select('id')
      .orderBy([(m) => m.reports.count().desc(), (m) => m.skills.count().asc(), (m) => m.id.asc()])
      .all(),
  'a many-to-many relation with a condition': (_, orm) =>
    orm.Member.where((m) => m.id.lt(40))
      .select('id')
      .orderBy([(m) => m.skills.count((s) => s.name.neq('skill 2')).desc(), (m) => m.id.asc()])
      .all(),
  'with included rows and a count of them': (_, orm) =>
    byMembers(orm.Team)
      .select('id')
      .include('members', (m) => m.select('id').orderBy((x) => x.id.asc()))
      .limit(5)
      .all(),
  'keys that differ in case but are equal to the outer row': (_, orm) =>
    orm.Label.orderBy([(l) => l.uses.count().desc(), (l) => l.code.asc()]).all(),
  'the first row': (_, orm) => byMembers(orm.Team).first(),
  'rows read one after another': async (_, orm) => {
    const ids: unknown[] = [];
    for await (const team of byMembers(orm.Team).all()) ids.push([team.tenant, team.id]);
    return ids;
  },
  'a prepared statement': async (db, orm) => {
    const statement = await db.prepare({ weight: 'pg/int4@1', tenant: 'pg/int4@1' }, (params) =>
      orm.Team.where((t) => t.tenant.eq(params.tenant))
        .orderBy([
          (t) => t.members.count((m) => m.weight.gt(params.weight)).desc(),
          (t) => t.id.asc(),
        ])
        .prepared.all(),
    );
    return [
      await statement.query(db.runtime(), { weight: 5, tenant: 1 }),
      await statement.query(db.runtime(), { weight: 2, tenant: 2 }),
    ];
  },
};

const eq = (table: string, column: string, value: number) =>
  BinaryExpr.eq(ColumnRef.of(table, column), LiteralExpr.of(value));

function rewriting(change: (select: SelectAst) => SelectAst): SqlMiddleware {
  return {
    name: 'rewriting',
    familyId: 'sql',
    beforeCompile: async (draft) => ({
      ...draft,
      ast: draft.ast.rewrite({ select: change }) as SelectAst,
    }),
  };
}

const addWhere = (select: SelectAst, condition: BinaryExpr | NullCheckExpr) =>
  select.withWhere(select.where === undefined ? condition : AndExpr.of([select.where, condition]));
const aliasOf = (select: SelectAst, name: string) =>
  select.from?.kind === 'table-source' && select.from.name === name
    ? (select.from.alias ?? select.from.name)
    : undefined;

const middlewares: Record<string, readonly SqlMiddleware[]> = {
  'no middleware': [],
  'a middleware that filters the counted rows': [
    rewriting((select) => {
      const alias = aliasOf(select, 'members');
      return alias === undefined ? select : addWhere(select, eq(alias, 'weight', 3));
    }),
  ],
  'a middleware that filters the ordered rows, and one that limits them': [
    rewriting((select) => {
      const alias = aliasOf(select, 'teams');
      return alias === undefined ? select : addWhere(select, eq(alias, 'tenant', 1));
    }),
    rewriting((select) => (aliasOf(select, 'teams') === undefined ? select : select.withLimit(3))),
  ],
};

describe('integration/order by a count of rows that no index finds', () => {
  let database: DevDatabase;
  beforeAll(async () => {
    database = await createDevDatabase();
    await runSql(seed);
  }, timeouts.spinUpPpgDev);
  afterAll(() => database.close(), timeouts.spinUpPpgDev);

  async function runSql(sql: string) {
    const client = new Client({ connectionString: database.connectionString });
    await client.connect();
    await client.query(sql);
    await client.end();
  }

  async function run(middleware: readonly SqlMiddleware[]) {
    const sent: string[] = [];
    const query = Client.prototype.query;
    const spy = vi.spyOn(Client.prototype, 'query').mockImplementation(function (
      this: Client,
      ...args: unknown[]
    ) {
      const [statement] = args;
      sent.push(
        typeof statement === 'string' ? statement : String((statement as { text: string }).text),
      );
      return Reflect.apply(query, this, args);
    });
    const db = clientOf(database.connectionString, middleware);
    try {
      const results: Record<string, unknown> = {};
      const joinsCounts: Record<string, boolean> = {};
      for (const [name, call] of Object.entries(calls)) {
        sent.length = 0;
        results[name] = await call(db, db.orm.public);
        joinsCounts[name] = sent.some((sql) => sql.startsWith('WITH "__prisma_counts_0" AS'));
      }
      return { results, joinsCounts };
    } finally {
      await db.close();
      spy.mockRestore();
      // The development server keeps one session for all connections, and with it the names of prepared statements.
      await runSql('deallocate all');
    }
  }

  const every = (value: boolean) =>
    Object.fromEntries(Object.keys(calls).map((name) => [name, value]));

  it.each(Object.keys(middlewares))(
    'gives the rows that a count for each row gives, under %s',
    async (name) => {
      const middleware = middlewares[name]!;
      const joined = await run(middleware);
      const correlated = await run([
        ...middleware,
        { name: 'reads the tree', familyId: 'sql', beforeEncode: async () => undefined },
      ]);

      expect({ joined: joined.joinsCounts, correlated: correlated.joinsCounts }).toEqual({
        joined: every(true),
        correlated: every(false),
      });
      expect(joined.results).toEqual(correlated.results);
      expect(joined.results['all rows by a key of two columns']).not.toEqual([]);
    },
    timeouts.spinUpPpgDev,
  );
});
