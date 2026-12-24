import { type ContractExecutionSection, executionHash } from '@internal/contract/types';
import {
  applyMutationDefaults,
  collectMutationDefaultGenerators,
  type MutationDefaultsOptions,
} from '@internal/framework-components/runtime';
import { validateSqlContractFully } from '@internal/sql-contract/validators';
import {
  AndExpr,
  BinaryExpr,
  ColumnRef,
  DerivedTableSource,
  ExistsExpr,
  IdentifierRef,
  OrderByItem,
  ParamRef,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { describe, expect, it, vi } from 'vitest';
import { sql } from '../../src/runtime/sql';
import { contract as contractJson } from '../fixtures/contract';
import type { Contract } from '../fixtures/generated/contract';
import { booleanCodecDescriptors } from './boolean-codec-descriptors';

/** The one aggregate these plan-shape cases invoke; every other pair stays undeclared and is rejected. */
const emptyAggregateRegistry = {
  resolve: (operation: string) =>
    operation === 'count'
      ? {
          operation,
          output: { codecId: 'pg/int8@1' },
          nullable: false as const,
          emptyResultWire: '0',
          lower: undefined,
        }
      : undefined,
  values: function* () {
    yield {
      operation: 'count',
      input: { kind: 'any' as const },
      output: { kind: 'codec' as const, codecId: 'pg/int8@1' },
      nullable: false as const,
      emptyResultWire: '0',
    };
  },
};

// ---------------------------------------------------------------------------
// Fixture: real contract with users + posts
// ---------------------------------------------------------------------------

const sqlContract = validateSqlContractFully<Contract>(contractJson);

const registeredCodecIds = new Set(['pg/bool@1', 'pg/int4@1', 'pg/text@1']);

const stubBase = {
  operations: {},
  codecs: {},
  codecDescriptors: {
    ...booleanCodecDescriptors,
    descriptorFor: (codecId: string) => (registeredCodecIds.has(codecId) ? {} : undefined),
  },
  queryOperations: { byCodecId: new Map(), byName: new Map(), fnsFallback: new Map() },
  aggregateDescriptors: emptyAggregateRegistry,
  types: {},
  applyMutationDefaults: () => [],
};

const stubInferer = { inferCodec: () => 'pg/text@1' };

function db() {
  return sql({
    context: { ...stubBase, contract: sqlContract } as unknown as ExecutionContext<
      typeof sqlContract
    >,
    rawCodecInferer: stubInferer,
  });
}

function dbNoCapabilities() {
  const noLateralContract = validateSqlContractFully<Contract>({
    ...contractJson,
    requiredCapabilities: [],
  });
  return sql({
    context: { ...stubBase, contract: noLateralContract } as unknown as ExecutionContext<
      typeof noLateralContract
    >,
    rawCodecInferer: stubInferer,
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getAst(builder: { buildAst(): SelectAst }): SelectAst {
  return builder.buildAst();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('sql', () => {
  it('exposes table proxies for all tables in contract', () => {
    const d = db();
    expect(d.public.users).toBeDefined();
    expect(d.public.posts).toBeDefined();
  });

  it('returns undefined for an unknown table in a namespace', () => {
    const d = db();
    expect((d.public as Record<string, unknown>)['nonexistent']).toBeUndefined();
  });
});

describe('TableProxy', () => {
  it('as() produces proxy with rebound alias', () => {
    const d = db();
    const u1 = d.public.users.as('u1');
    const ast = u1.buildAst() as TableSource;
    expect(ast).toBeInstanceOf(TableSource);
    expect(ast.name).toBe('users');
    expect(ast.alias).toBe('u1');
    expect(ast.namespaceId).toBe('public');
  });
});

describe('select', () => {
  it('select by column names produces ProjectionItems', () => {
    const ast = getAst(db().public.users.select('id', 'name'));
    expect(ast.projection).toHaveLength(2);
    expect(ast.projection[0]!.alias).toBe('id');
    expect(ast.projection[0]!.expr).toBeInstanceOf(IdentifierRef);
    expect((ast.projection[0]!.expr as IdentifierRef).name).toBe('id');
    expect(ast.projection[1]!.alias).toBe('name');
  });

  it('select with aliased expression', () => {
    const ast = getAst(db().public.users.select('upper_name', (f, _fns) => f.name));
    expect(ast.projection).toHaveLength(1);
    expect(ast.projection[0]!.alias).toBe('upper_name');
    expect(ast.projection[0]!.expr).toBeInstanceOf(ColumnRef);
    expect((ast.projection[0]!.expr as ColumnRef).column).toBe('name');
  });

  it('select with callback record', () => {
    const ast = getAst(db().public.users.select((f) => ({ myId: f.id, myName: f.name })));
    expect(ast.projection).toHaveLength(2);
    expect(ast.projection[0]!.alias).toBe('myId');
    expect(ast.projection[1]!.alias).toBe('myName');
  });

  it('computed projections carry the codec of their return type', () => {
    const ast = getAst(
      db().public.users.select((f, fns) => ({
        isFirst: fns.eq(f.id, 1),
        hasPosts: fns.exists(db().public.posts.select('id')),
      })),
    );
    expect(ast.projection.map((item) => [item.alias, item.codec])).toEqual([
      ['isFirst', { codecId: 'pg/bool@1' }],
      ['hasPosts', { codecId: 'pg/bool@1' }],
    ]);
  });

  it('an aliased computed projection carries the codec of its return type', () => {
    const ast = getAst(db().public.users.select('isFirst', (f, fns) => fns.eq(f.id, 1)));
    expect(ast.projection.map((item) => item.codec)).toEqual([{ codecId: 'pg/bool@1' }]);
  });

  it('a computed projection whose codec id the stack does not register is refused', () => {
    const d = sql({
      context: {
        ...stubBase,
        codecDescriptors: { ...booleanCodecDescriptors, descriptorFor: () => undefined },
        contract: sqlContract,
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    expect(() => d.public.users.select('isFirst', (f, fns) => fns.eq(f.id, 1))).toThrow(
      expect.objectContaining({ code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING' }),
    );
  });

  it('a computed projection whose codec needs type parameters carries no codec', () => {
    const requiresTypeName = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: () => ({ issues: [{ message: 'typeName must be a string' }] }),
      },
    };
    const d = sql({
      context: {
        ...stubBase,
        codecDescriptors: {
          ...booleanCodecDescriptors,
          descriptorFor: () => ({ paramsSchema: requiresTypeName }),
        },
        contract: sqlContract,
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    const ast = getAst(
      d.public.users.select('mood', (_f, fns) => fns.raw`'happy'`.returns('pg/enum@1')),
    );
    expect(ast.projection.map((item) => item.codec)).toEqual([undefined]);
  });

  it('chained select accumulates projections', () => {
    const ast = getAst(db().public.users.select('id').select('name'));
    expect(ast.projection).toHaveLength(2);
    expect(ast.projection[0]!.alias).toBe('id');
    expect(ast.projection[1]!.alias).toBe('name');
  });
});

describe('where', () => {
  it('single where produces BinaryExpr', () => {
    const ast = getAst(
      db()
        .public.users.select('id')
        .where((f, fns) => fns.eq(f.id, 1)),
    );
    expect(ast.where).toBeInstanceOf(BinaryExpr);
    expect((ast.where as BinaryExpr).op).toBe('eq');
  });

  it('multiple where calls produce AndExpr', () => {
    const ast = getAst(
      db()
        .public.users.select('id')
        .where((f, fns) => fns.eq(f.id, 1))
        .where((f, fns) => fns.gt(f.id, 0)),
    );
    expect(ast.where).toBeInstanceOf(AndExpr);
    expect((ast.where as AndExpr).exprs).toHaveLength(2);
  });
});

describe('immutability', () => {
  it('where does not mutate original builder', () => {
    const base = db().public.users.select('id');
    const filtered = base.where((f, fns) => fns.eq(f.id, 1));
    expect(getAst(base).where).toBeUndefined();
    expect(getAst(filtered).where).toBeDefined();
  });

  it('select does not mutate original builder', () => {
    const base = db().public.users.select('id');
    const extended = base.select('name');
    expect(getAst(base).projection).toHaveLength(1);
    expect(getAst(extended).projection).toHaveLength(2);
  });
});

describe('joins', () => {
  it('innerJoin produces JoinAst with inner type', () => {
    const ast = getAst(
      db()
        .public.users.innerJoin(db().public.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
        .select('name', 'title'),
    );
    expect(ast.joins).toHaveLength(1);
    expect(ast.joins![0]!.joinType).toBe('inner');
    expect(ast.joins![0]!.source).toBeInstanceOf(TableSource);
    expect(ast.joins![0]!.on).toBeInstanceOf(BinaryExpr);
  });

  it('outerLeftJoin produces JoinAst with left type', () => {
    const ast = getAst(
      db()
        .public.users.outerLeftJoin(db().public.posts, (f, fns) =>
          fns.eq(f.users.id, f.posts.user_id),
        )
        .select('name'),
    );
    expect(ast.joins![0]!.joinType).toBe('left');
  });

  it('outerRightJoin produces JoinAst with right type', () => {
    const ast = getAst(
      db()
        .public.users.outerRightJoin(db().public.posts, (f, fns) =>
          fns.eq(f.users.id, f.posts.user_id),
        )
        .select('title'),
    );
    expect(ast.joins![0]!.joinType).toBe('right');
  });

  it('outerFullJoin produces JoinAst with full type', () => {
    const ast = getAst(
      db()
        .public.users.outerFullJoin(db().public.posts, (f, fns) =>
          fns.eq(f.users.id, f.posts.user_id),
        )
        .select((f) => ({ name: f.users.name })),
    );
    expect(ast.joins![0]!.joinType).toBe('full');
  });

  it('top-level fields of joined tables are qualified with their own table', () => {
    const d = db();
    const ast = getAst(
      d.public.users
        .innerJoin(d.public.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
        .select((f) => ({ email: f.email, title: f.title })),
    );
    expect(ast.projection.map((item) => item.expr)).toEqual([
      ColumnRef.of('users', 'email'),
      ColumnRef.of('posts', 'title'),
    ]);
  });

  it('a column name both joined tables have is not a top-level field', () => {
    const d = db();
    const joined = d.public.users.innerJoin(d.public.posts, (f, fns) =>
      fns.eq(f.users.id, f.posts.user_id),
    );
    expect(() => joined.select('id' as never)).toThrow(
      expect.objectContaining({ code: 'ORM.COLUMN_AMBIGUOUS' }),
    );
  });

  it('a column name three joined tables have is not a top-level field', () => {
    const d = db();
    const joined = d.public.users
      .innerJoin(d.public.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
      .innerJoin(d.public.profiles, (f, fns) => fns.eq(f.users.id, f.profiles.user_id));
    expect(() => joined.select('id' as never)).toThrow(
      expect.objectContaining({ code: 'ORM.COLUMN_AMBIGUOUS' }),
    );
    const ast = getAst(joined.select((f) => ({ id: f.profiles.id, email: f.email })));
    expect(ast.projection.map((item) => item.expr)).toEqual([
      ColumnRef.of('profiles', 'id'),
      ColumnRef.of('users', 'email'),
    ]);
  });

  it('top-level fields from the nullable side of an outer join stay qualified', () => {
    const d = db();
    const ast = getAst(
      d.public.users
        .outerLeftJoin(d.public.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
        .select((f) => ({ email: f.email, title: f.title })),
    );
    expect(ast.projection.map((item) => item.expr)).toEqual([
      ColumnRef.of('users', 'email'),
      ColumnRef.of('posts', 'title'),
    ]);
  });

  it('join on expression references columns from both sides', () => {
    const ast = getAst(
      db()
        .public.users.innerJoin(db().public.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
        .select('name'),
    );
    const on = ast.joins![0]!.on as BinaryExpr;
    const left = on.left as ColumnRef;
    const right = on.right as ColumnRef;
    expect(left.table).toBe('users');
    expect(left.column).toBe('id');
    expect(right.table).toBe('posts');
    expect(right.column).toBe('user_id');
  });
});

describe('self-join via as()', () => {
  it('self-join with aliased tables', () => {
    const d = db();
    const u1 = d.public.users.as('u1');
    const u2 = d.public.users.as('u2');
    const ast = getAst(
      u1
        .innerJoin(u2, (f, fns) => fns.eq(f.u1.id, f.u2.invited_by_id))
        .select((f) => ({ inviter: f.u1.name, invitee: f.u2.name })),
    );
    expect(ast.from).toBeInstanceOf(TableSource);
    expect((ast.from as TableSource).alias).toBe('u1');
    expect(ast.joins).toHaveLength(1);
    expect((ast.joins![0]!.source as TableSource).alias).toBe('u2');
  });

  it('a column name three aliases share is not a top-level field', () => {
    const d = db();
    const joined = d.public.users
      .as('u1')
      .innerJoin(d.public.users.as('u2'), (f, fns) => fns.eq(f.u1.id, f.u2.id))
      .innerJoin(d.public.users.as('u3'), (f, fns) => fns.eq(f.u1.id, f.u3.id));
    expect(() => joined.select('email' as never)).toThrow(
      expect.objectContaining({ code: 'ORM.COLUMN_AMBIGUOUS' }),
    );
    const ast = getAst(joined.select((f) => ({ email: f.u3.email })));
    expect(ast.projection.map((item) => item.expr)).toEqual([ColumnRef.of('u3', 'email')]);
  });
});

describe('orderBy', () => {
  it('orderBy string with desc direction', () => {
    const ast = getAst(
      db().public.users.select('id', 'name').orderBy('name', { direction: 'desc' }),
    );
    expect(ast.orderBy).toHaveLength(1);
    expect(ast.orderBy![0]!.dir).toBe('desc');
    expect(ast.orderBy![0]!.expr).toBeInstanceOf(IdentifierRef);
    expect((ast.orderBy![0]!.expr as IdentifierRef).name).toBe('name');
  });

  it('orderBy carries null placement into the order item', () => {
    const ast = getAst(
      db()
        .public.users.select('id')
        .orderBy('name', { direction: 'asc', nulls: 'last' })
        .orderBy((f) => f.id, { direction: 'desc', nulls: 'first' }),
    );
    expect(ast.orderBy).toEqual([
      OrderByItem.asc(IdentifierRef.of('name'), { nulls: 'last' }),
      OrderByItem.desc(IdentifierRef.of('id'), { nulls: 'first' }),
    ]);
  });

  it('orderBy refuses a direction outside asc and desc', () => {
    expect(() =>
      db()
        .public.users.select('id')
        .orderBy('name', { direction: 'asc, (SELECT 1)' as never }),
    ).toThrow(expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }));
  });

  it('orderBy refuses a null placement outside first and last', () => {
    expect(() =>
      db()
        .public.users.select('id')
        .orderBy((f) => f.id, { nulls: 'last, (SELECT 1)' as never }),
    ).toThrow(expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }));
  });

  it('orderBy defaults to asc', () => {
    const ast = getAst(db().public.users.select('id').orderBy('id'));
    expect(ast.orderBy![0]!.dir).toBe('asc');
  });

  it('orderBy with expression callback', () => {
    const ast = getAst(
      db()
        .public.users.select('id')
        .orderBy((f) => f.id),
    );
    expect(ast.orderBy).toHaveLength(1);
    expect(ast.orderBy![0]!.expr).toBeInstanceOf(IdentifierRef);
  });

  it('orderBy callback qualifies a column the select does not name', () => {
    const ast = getAst(
      db()
        .public.users.select('id')
        .orderBy((f) => f.name),
    );
    expect(ast.orderBy).toEqual([OrderByItem.asc(ColumnRef.of('users', 'name'))]);
  });

  it('orderBy callback reads a select alias that passes its own column through', () => {
    const ast = getAst(
      db()
        .public.users.select('name', (f) => f.name)
        .orderBy((f) => f.name),
    );
    expect(ast.orderBy).toEqual([OrderByItem.asc(IdentifierRef.of('name'))]);
  });

  it('orderBy callback reads a select alias, not the column it shadows', () => {
    const ast = getAst(
      db()
        .public.users.select('name', (f) => f.email)
        .orderBy((f) => f.name),
    );
    expect(ast.orderBy).toEqual([OrderByItem.asc(IdentifierRef.of('name'))]);
  });

  it('multiple orderBy calls accumulate', () => {
    const ast = getAst(
      db().public.users.select('id', 'name').orderBy('id').orderBy('name', { direction: 'desc' }),
    );
    expect(ast.orderBy).toHaveLength(2);
  });
});

describe('groupBy and having', () => {
  it('groupBy transitions builder and produces groupBy on AST', () => {
    const ast = getAst(db().public.posts.select('user_id').groupBy('user_id'));
    expect(ast.groupBy).toHaveLength(1);
    expect(ast.groupBy![0]).toBeInstanceOf(IdentifierRef);
    expect((ast.groupBy![0] as IdentifierRef).name).toBe('user_id');
  });

  it('having adds HAVING clause', () => {
    const ast = getAst(
      db()
        .public.posts.select('user_id')
        .select('cnt', (_f, fns) => fns.count())
        .groupBy('user_id')
        .having((_f, fns) => fns.gt(fns.count(), 1)),
    );
    expect(ast.having).toBeDefined();
    expect(ast.having).toBeInstanceOf(BinaryExpr);
  });

  it('groupBy with expression callback', () => {
    const ast = getAst(
      db()
        .public.posts.select('user_id')
        .groupBy((f) => f.user_id),
    );
    expect(ast.groupBy).toHaveLength(1);
  });
});

describe('limit and offset', () => {
  it('limit sets limit on AST', () => {
    const ast = getAst(db().public.users.select('id').limit(10));
    expect(ast.limit).toBe(10);
  });

  it('offset sets offset on AST', () => {
    const ast = getAst(db().public.users.select('id').offset(5));
    expect(ast.offset).toBe(5);
  });

  it('limit and offset together', () => {
    const ast = getAst(db().public.users.select('id').limit(10).offset(5));
    expect(ast.limit).toBe(10);
    expect(ast.offset).toBe(5);
  });
});

describe('distinct', () => {
  it('distinct sets distinct on AST', () => {
    const ast = getAst(db().public.users.select('id').distinct());
    expect(ast.distinct).toBe(true);
  });

  it('distinctOn sets distinctOn on AST', () => {
    const ast = getAst(db().public.users.select('id', 'name').distinctOn('id'));
    expect(ast.distinctOn).toHaveLength(1);
    expect(ast.distinctOn![0]).toBeInstanceOf(IdentifierRef);
  });

  it('distinctOn throws without capability', () => {
    const query = dbNoCapabilities().public.users.select('id') as unknown as {
      distinctOn(s: string): void;
    };
    expect(() => query.distinctOn('id')).toThrow(
      '`distinctOn()` is unavailable: your contract declares no dependency on `db.distinctOn`',
    );
  });
});

describe('lateral joins', () => {
  it('lateralJoin produces lateral JoinAst with DerivedTableSource', () => {
    const d = db();
    const ast = getAst(
      d.public.users
        .lateralJoin('recent_posts', (lateral) =>
          lateral
            .from(d.public.posts)
            .select('title')
            .where((f, fns) => fns.eq(f.posts.user_id, f.users.id))
            .limit(3),
        )
        .select('name', 'title'),
    );
    expect(ast.joins).toHaveLength(1);
    expect(ast.joins![0]!.lateral).toBe(true);
    expect(ast.joins![0]!.source).toBeInstanceOf(DerivedTableSource);
    expect((ast.joins![0]!.source as DerivedTableSource).alias).toBe('recent_posts');
  });

  it('inside a lateral subquery, a name the parent tables also have needs its table', () => {
    const d = db();
    const fields: object[] = [];
    d.public.users
      .innerJoin(d.public.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
      .lateralJoin('profile', (lateral) =>
        lateral
          .from(d.public.profiles)
          .select('bio')
          .where((f, fns) => {
            fields.push(f);
            return fns.eq(f.profiles.user_id, f.users.id);
          }),
      );
    expect(fields).toHaveLength(1);
    const [f] = fields;
    expect(Reflect.get(f ?? {}, 'bio')).toBeDefined();
    expect(() => Reflect.get(f ?? {}, 'id')).toThrow(
      expect.objectContaining({ code: 'ORM.COLUMN_AMBIGUOUS' }),
    );
  });

  it('lateralJoin throws without capability', () => {
    const d = dbNoCapabilities();
    const users = d.public.users as unknown as { lateralJoin(alias: string, fn: unknown): void };
    expect(() =>
      users.lateralJoin(
        'x',
        (lateral: { from(t: unknown): { select(...args: string[]): unknown } }) =>
          lateral.from(d.public.posts).select('id'),
      ),
    ).toThrow(
      '`lateralJoin()` is unavailable: your contract declares no dependency on `db.lateral`',
    );
  });

  it('outerFullJoin throws without capability', () => {
    const d = dbNoCapabilities();
    const users = d.public.users as unknown as { outerFullJoin(other: unknown, on: unknown): void };
    expect(() => users.outerFullJoin(d.public.posts, () => undefined)).toThrow(
      '`outerFullJoin()` is unavailable: your contract declares no dependency on `db.fullJoin`',
    );
  });

  it('outerFullJoin after another join throws without capability', () => {
    const d = dbNoCapabilities();
    const joined = d.public.users.innerJoin(d.public.posts, (f, fns) =>
      fns.eq(f.users.id, f.posts.user_id),
    ) as unknown as { outerFullJoin(other: unknown, on: unknown): void };
    expect(() => joined.outerFullJoin(d.public.profiles, () => undefined)).toThrow(
      '`outerFullJoin()` is unavailable: your contract declares no dependency on `db.fullJoin`',
    );
  });

  it('outerRightJoin throws without capability', () => {
    const d = dbNoCapabilities();
    const users = d.public.users as unknown as {
      outerRightJoin(other: unknown, on: unknown): void;
    };
    expect(() => users.outerRightJoin(d.public.posts, () => undefined)).toThrow(
      '`outerRightJoin()` is unavailable: your contract declares no dependency on `db.rightJoin`',
    );
  });

  it('outerRightJoin after another join throws without capability', () => {
    const d = dbNoCapabilities();
    const joined = d.public.users.innerJoin(d.public.posts, (f, fns) =>
      fns.eq(f.users.id, f.posts.user_id),
    ) as unknown as { outerRightJoin(other: unknown, on: unknown): void };
    expect(() => joined.outerRightJoin(d.public.profiles, () => undefined)).toThrow(
      '`outerRightJoin()` is unavailable: your contract declares no dependency on `db.rightJoin`',
    );
  });
});

describe('subquery as join source', () => {
  it('select query .as() produces JoinSource backed by DerivedTableSource', () => {
    const sub = db().public.posts.select('user_id').as('sub');
    const source = sub.buildAst() as DerivedTableSource;
    expect(source).toBeInstanceOf(DerivedTableSource);
    expect(source.alias).toBe('sub');
  });

  it('subquery can be used in innerJoin', () => {
    const d = db();
    const sub = d.public.posts.select('user_id').as('sub');
    const ast = getAst(
      d.public.users.innerJoin(sub, (f, fns) => fns.eq(f.users.id, f.sub.user_id)).select('name'),
    );
    expect(ast.joins).toHaveLength(1);
    expect(ast.joins![0]!.source).toBeInstanceOf(DerivedTableSource);
  });
});

describe('subquery in exists/in', () => {
  it('subquery implements buildAst for exists()', () => {
    const d = db();
    const sub = d.public.posts.select('id');
    // sub should have buildAst() for Subquery interface
    const ast = sub.buildAst();
    expect(ast).toBeInstanceOf(SelectAst);
  });

  it('subquery used in where with exists', () => {
    const d = db();
    const ast = getAst(
      d.public.users
        .select('id')
        .where((f, fns) =>
          fns.exists(d.public.posts.select('id').where((pf, pfns) => pfns.eq(pf.user_id, f.id))),
        ),
    );
    expect(ast.where).toBeInstanceOf(ExistsExpr);
  });

  it('outer top-level field used inside correlated subquery emits a qualified ColumnRef', () => {
    const d = db();
    const ast = getAst(
      d.public.users
        .select('id')
        .where((f, fns) =>
          fns.exists(d.public.posts.select('id').where((pf, pfns) => pfns.eq(pf.user_id, f.id))),
        ),
    );
    const subAst = (ast.where as ExistsExpr).subquery;
    const subWhere = subAst.where as BinaryExpr;
    expect(subWhere.right).toBeInstanceOf(ColumnRef);
    expect((subWhere.right as ColumnRef).table).toBe('users');
    expect((subWhere.right as ColumnRef).column).toBe('id');
  });
});

describe('grouped query methods', () => {
  it('grouped query supports orderBy', () => {
    const ast = getAst(
      db()
        .public.posts.select('user_id')
        .groupBy('user_id')
        .orderBy('user_id', { direction: 'desc' }),
    );
    expect(ast.orderBy).toHaveLength(1);
    expect(ast.orderBy![0]!.dir).toBe('desc');
  });

  it('grouped query supports limit/offset', () => {
    const ast = getAst(db().public.posts.select('user_id').groupBy('user_id').limit(5).offset(10));
    expect(ast.limit).toBe(5);
    expect(ast.offset).toBe(10);
  });

  it('grouped query supports distinct', () => {
    const ast = getAst(db().public.posts.select('user_id').groupBy('user_id').distinct());
    expect(ast.distinct).toBe(true);
  });

  it('grouped query supports as() for subquery', () => {
    const sub = db().public.posts.select('user_id').groupBy('user_id').as('grouped');
    const source = sub.buildAst() as DerivedTableSource;
    expect(source).toBeInstanceOf(DerivedTableSource);
    expect(source.alias).toBe('grouped');
  });

  it('grouped query supports chained groupBy', () => {
    const ast = getAst(
      db().public.posts.select('user_id', 'views').groupBy('user_id').groupBy('views'),
    );
    expect(ast.groupBy).toHaveLength(2);
  });
});

describe('mutation defaults', () => {
  function dbWithSpy() {
    const spy = vi.fn(() => []);
    const d = sql({
      context: {
        ...stubBase,
        contract: sqlContract,
        applyMutationDefaults: spy,
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    return { d, spy };
  }

  it('INSERT calls applyMutationDefaults with op create', () => {
    const { d, spy } = dbWithSpy();
    d.public.users.insert([{ id: 1, name: 'A', email: 'a@b.com' }]).build();
    expect(spy).toHaveBeenCalledWith({
      op: 'create',
      entry: 'users',
      namespace: 'public',
      values: { id: 1, name: 'A', email: 'a@b.com' },
    });
  });

  it('UPDATE calls applyMutationDefaults with op update', () => {
    const { d, spy } = dbWithSpy();
    d.public.users
      .update({ name: 'B' })
      .where((f, fns) => fns.eq(f.id, 1))
      .build();
    expect(spy).toHaveBeenCalledWith({
      op: 'update',
      entry: 'users',
      namespace: 'public',
      values: { name: 'B' },
    });
  });
  it('treats a key present with an undefined value as explicit, so no default fills it', () => {
    const execution: ContractExecutionSection = {
      executionHash: executionHash('test'),
      mutations: {
        defaults: [
          {
            ref: { namespace: 'public', entry: 'users', field: 'email' },
            onCreate: { kind: 'generator', id: 'fill' },
            onUpdate: { kind: 'generator', id: 'fill' },
          },
        ],
      },
    };
    const generators = collectMutationDefaultGenerators([
      {
        id: 'test',
        mutationDefaultGenerators: () => [
          { id: 'fill', generate: () => 'filled@x.com', stability: 'field' },
        ],
      },
    ]);
    const d = sql({
      context: {
        ...stubBase,
        contract: sqlContract,
        applyMutationDefaults: (options: MutationDefaultsOptions) =>
          applyMutationDefaults(execution, generators, options),
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    const emailOf = (row: Readonly<Record<string, unknown>> | undefined) =>
      (row?.['email'] as { readonly value: unknown } | undefined)?.value;

    const inserted = d.public.users
      .insert([
        { id: 1, name: 'A', email: undefined },
        { id: 2, name: 'B' },
      ] as never)
      .build().ast;
    if (inserted.kind !== 'insert') throw new Error('expected insert');
    expect(inserted.rows.map(emailOf)).toEqual([undefined, 'filled@x.com']);

    const updated = d.public.users
      .update({ name: 'C', email: undefined } as never)
      .where((f, fns) => fns.eq(f.id, 1))
      .build().ast;
    if (updated.kind !== 'update') throw new Error('expected update');
    expect(emailOf(updated.set)).toBeUndefined();
    expect(updated.set).toHaveProperty('email');
  });
});

describe('INSERT from a select', () => {
  it('keeps the source predicate and binds constants with the destination codecs', () => {
    const d = db();
    const source = d.public.users.select('name').where((f, fn) => fn.eq(f.id, 1));
    const plan = d.public.users
      .insert(source, { id: 5, email: 'new@example.com' })
      .returning('id')
      .build();

    const ast = plan.ast;
    if (ast.kind !== 'insert') throw new Error('expected insert');
    expect(ast.select?.projection.map((p) => p.alias)).toEqual(['name', 'id', 'email']);
    expect(ast.select?.projection[1]?.expr).toMatchObject({
      kind: 'param-ref',
      value: 5,
      codec: { codecId: 'pg/int4@1' },
    });
    expect(
      ast.collectParamRefs().map((ref) => (ref.kind === 'param-ref' ? ref.value : null)),
    ).toEqual([5, 'new@example.com', 1]);
    expect(ast.returning?.map((item) => item.alias)).toEqual(['id']);
    expect(source.buildAst().projection.map((p) => p.alias)).toEqual(['name']);
  });

  it('accepts a complete select without constants', () => {
    const d = db();
    const source = d.public.users.select('email', 'name', 'id');
    expect(d.public.users.insert(source).buildAst().select).toEqual(source.buildAst());
  });

  it('replaces a select with literal rows and rewrites its parameters independently', () => {
    const users = db().public.users;
    const source = users.select('id', 'email').where((f, fn) => fn.eq(f.id, 1));
    const ast = users.insert(source, { name: 'copy' }).buildAst();

    expect(ast.withRows([{}]).select).toBeUndefined();
    expect(ast.rows).toEqual([]);
    const rewritten = ast.rewrite({ paramRef: (ref) => ParamRef.of(String(ref.value)) });
    expect(rewritten.collectParamRefs()).toMatchObject([{ value: 'copy' }, { value: '1' }]);
    expect(ast.collectParamRefs()).toMatchObject([{ value: 'copy' }, { value: 1 }]);
    expect(() => ast.withSelect(SelectAst.noFrom())).toThrow(/projection/);
  });

  function insertDynamically(source: unknown, values?: unknown) {
    const users = db().public.users;
    return Reflect.apply(users.insert, users, [source, values]);
  }

  it('omits undefined constants but binds explicit null in an insert from a select', () => {
    const source = db().public.users.select('id', 'name', 'email');
    const omitted = insertDynamically(source, { invited_by_id: undefined }).buildAst();
    expect(omitted.select).toEqual(source.buildAst());
    expect(omitted.collectParamRefs()).toEqual([]);

    const explicit = insertDynamically(source, { invited_by_id: null }).buildAst();
    expect(explicit.collectParamRefs()).toMatchObject([{ value: null }]);
  });

  it('checks dynamic inputs before sending a statement to the database', () => {
    const users = db().public.users;
    const wrongType = users.select((f) => ({ id: f.name, name: f.name, email: f.email }));
    const nullable = users.select((f) => ({ id: f.invited_by_id, name: f.name, email: f.email }));
    const partial = users.select('id', 'name');

    expect(() => insertDynamically(wrongType)).toThrow(/incompatible/);
    expect(() => insertDynamically(nullable)).toThrow(/incompatible/);
    expect(() => insertDynamically(partial, { email: null })).toThrow(/email/);
    expect(() => insertDynamically(partial, { email: undefined })).toThrow(
      /Missing required insert column "email"/,
    );
    expect(() => insertDynamically(partial)).toThrow(/email/);
  });

  it('rejects duplicate aliases and unknown destination columns from dynamic calls', () => {
    const d = db();
    const source = d.public.users.select('id', 'email', 'name');
    expect(() => insertDynamically(source, { id: 42 })).toThrow(/id/);
    expect(() => insertDynamically(source, { typo: 'oops' })).toThrow(/typo/);
    expect(() => insertDynamically(source, { typo: undefined })).toThrow(/typo/);
    expect(() => d.public.users.insert(source.select('name')).build()).toThrow(/name/);
  });
});

describe('INSERT multi-row', () => {
  it('empty array throws at build time', () => {
    expect(() => db().public.users.insert([]).build()).toThrow(
      'insert() called with an empty row array — at least one row is required',
    );
  });

  it('single row via array calls applyMutationDefaults once', () => {
    const spy = vi.fn(() => []);
    const d = sql({
      context: {
        ...stubBase,
        contract: sqlContract,
        applyMutationDefaults: spy,
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    d.public.articles.insert([{ title: 'A' }]).build();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({
      op: 'create',
      entry: 'articles',
      namespace: 'public',
      values: { title: 'A' },
    });
  });

  it('multi-row calls applyMutationDefaults once per row', () => {
    const spy = vi.fn(() => [{ field: 'id', value: 'generated-id' }]);
    const d = sql({
      context: {
        ...stubBase,
        contract: sqlContract,
        applyMutationDefaults: spy,
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    const plan = d.public.articles.insert([{ title: 'A' }, { title: 'B' }]).build();
    expect(spy).toHaveBeenCalledTimes(2);
    const params = plan.ast.collectParamRefs();
    expect(params).toHaveLength(4); // title + id (default) for each of 2 rows
  });

  it('multi-row with differing column sets passes each row through with its own columns only', () => {
    const d = db();
    const plan = d.public.users
      .insert([
        { id: 1, name: 'A', email: 'a@x.com' },
        { id: 2, name: 'B', email: 'b@x.com', invited_by_id: 1 },
      ])
      .build();
    const ast = plan.ast;
    expect(ast.kind).toBe('insert');
    if (ast.kind !== 'insert') throw new Error('expected insert');
    expect(ast.rows).toHaveLength(2);
    // each row carries exactly the columns the caller supplied — no cross-row fill
    expect(Object.keys(ast.rows[0]!).sort()).toEqual(['email', 'id', 'name']);
    expect(Object.keys(ast.rows[1]!).sort()).toEqual(['email', 'id', 'invited_by_id', 'name']);
  });

  it('multi-row with defaults hook: each row gets its own defaults independently', () => {
    const spy = vi.fn((args: { values: Record<string, unknown> }) => {
      if (args.values['title'] === 'A') {
        return [{ field: 'id', value: 'generated-id' }];
      }
      return [];
    });
    const d = sql({
      context: {
        ...stubBase,
        contract: sqlContract,
        applyMutationDefaults: spy,
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    const plan = d.public.articles.insert([{ title: 'A' }, { title: 'B' }]).build();
    expect(spy).toHaveBeenCalledTimes(2);
    const ast = plan.ast;
    if (ast.kind !== 'insert') throw new Error('expected insert');
    expect(ast.rows).toHaveLength(2);
    // row 0 got id from defaults; row 1 did not — no cross-row fill
    expect(Object.keys(ast.rows[0]!).sort()).toEqual(['id', 'title']);
    expect(Object.keys(ast.rows[1]!).sort()).toEqual(['title']);
  });
});

describe('UPDATE callback overload', () => {
  it('set clause carries a non-ParamRef expression node for callback-assigned column', () => {
    const d = db();
    const plan = d.public.users
      .update((f) => ({ name: f.name }))
      .where((f, fns) => fns.eq(f.id, 1))
      .build();
    const ast = plan.ast;
    if (ast.kind !== 'update') throw new Error('expected update');
    const nameValue = ast.set['name'];
    expect(nameValue).toBeDefined();
    expect(nameValue).not.toBeInstanceOf(ParamRef);
    expect(nameValue!.kind).toBe('column-ref');
  });

  it('mutation defaults hook fires once with op update for callback overload', () => {
    const spy = vi.fn(() => []);
    const d = sql({
      context: {
        ...stubBase,
        contract: sqlContract,
        applyMutationDefaults: spy,
      } as unknown as ExecutionContext<typeof sqlContract>,
      rawCodecInferer: stubInferer,
    });
    d.public.users
      .update((f) => ({ name: f.name }))
      .where((f, fns) => fns.eq(f.id, 1))
      .build();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ op: 'update', entry: 'users' }));
  });

  it('returning projections carry the codec of each returned column', () => {
    const insertAst = db()
      .public.users.insert([{ id: 1, name: 'Alice', email: 'alice@example.com' }])
      .returning('id', 'name')
      .build().ast;
    const updateAst = db()
      .public.users.update({ name: 'x' })
      .where((f, fns) => fns.eq(f.id, 42))
      .returning('id')
      .build().ast;
    if (insertAst.kind !== 'insert' || updateAst.kind !== 'update') {
      throw new Error('expected insert and update');
    }
    expect(insertAst.returning?.map((item) => [item.alias, item.codec?.codecId])).toEqual([
      ['id', 'pg/int4@1'],
      ['name', 'pg/text@1'],
    ]);
    expect(updateAst.returning?.map((item) => [item.alias, item.codec?.codecId])).toEqual([
      ['id', 'pg/int4@1'],
    ]);
  });

  it('where and returning clauses are identical between object and callback overloads', () => {
    const d = db();
    const objectPlan = d.public.users
      .update({ name: 'x' })
      .where((f, fns) => fns.eq(f.id, 42))
      .returning('id')
      .build();
    const callbackPlan = d.public.users
      .update((f) => ({ name: f.name }))
      .where((f, fns) => fns.eq(f.id, 42))
      .returning('id')
      .build();
    const objectAst = objectPlan.ast;
    const callbackAst = callbackPlan.ast;
    if (objectAst.kind !== 'update' || callbackAst.kind !== 'update') {
      throw new Error('expected update');
    }
    expect(callbackAst.where).toEqual(objectAst.where);
    expect(callbackAst.returning).toEqual(objectAst.returning);
  });
});
