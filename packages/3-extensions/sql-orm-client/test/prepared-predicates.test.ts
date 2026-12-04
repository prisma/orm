import {
  AggregateExpr,
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  CaseExpr,
  CastExpr,
  ColumnRef,
  collectOrderedParamRefs,
  DerivedTableSource,
  ExistsExpr,
  FunctionCallExpr,
  FunctionSource,
  JoinAst,
  JsonArrayAggExpr,
  JsonObjectExpr,
  ListExpression,
  LiteralExpr,
  NativeJsonValueProjection,
  NotExpr,
  NullCheckExpr,
  OperationExpr,
  OrderByItem,
  OrExpr,
  PreparedParamRef,
  ProjectionItem,
  RawExpr,
  SelectAst,
  SubqueryExpr,
  TableSource,
  WindowFuncExpr,
} from '@internal/sql-relational-core/ast';
import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { shorthandToWhereExpr } from '../src/filters';
import { COMPARISON_METHODS_META } from '../src/types';
import { bindWhereExpr } from '../src/where-binding';
import { createCollectionFor } from './collection-fixtures';
import { getTestContext, getTestContract, publicTables } from './helpers';

function parameter<C extends string, N extends boolean>(
  name: string,
  codecId: C,
  nullable: N,
): Expression<{ codecId: C; nullable: N }> {
  const ast = PreparedParamRef.of(name, { codecId }, nullable);
  return { returnType: { codecId, nullable }, buildAst: () => ast };
}

const id = parameter('id', 'pg/int4@1', false);
const email = parameter('email', 'pg/text@1', false);
const optional = parameter('optional', 'pg/int4@1', true);
const column = ColumnRef.of('users', 'id');
const contract = getTestContract();
const invalid = () => BinaryExpr.eq(column, optional.buildAst());
const select = (expr: AnyExpression) =>
  SelectAst.from(TableSource.named('users'))
    .withProjection([ProjectionItem.of('id', column)])
    .withWhere(expr);
const raw = (expr: AnyExpression) =>
  new RawExpr({ parts: ['(', expr, ')'], returns: { codecId: 'pg/bool@1', nullable: false } });

it('preserves prepared refs and stable slots in shorthand, callback, relations, terminal filters and mixed fixed lists', () => {
  const { collection } = createCollectionFor('User');
  const descriptions = [
    collection.where({ id }).select('id').prepared.all(),
    collection
      .where((user) => user.id.eq(id))
      .select('id')
      .prepared.all(),
    collection.select('id').prepared.first({ id }),
    collection.select('id').prepared.first((user) => user.id.eq(id)),
    collection
      .where((user) => user.posts.some((post) => post.id.eq(id)))
      .select('id')
      .prepared.all(),
    collection
      .where((user) => user.posts.some({ id }))
      .select('id')
      .prepared.all(),
    collection
      .include('posts', (posts) => posts.where({ id }).select('id'))
      .select('id')
      .prepared.all(),
  ];
  for (const description of descriptions) {
    const refs = collectOrderedParamRefs(description.plan.ast);
    expect(refs).toEqual([id.buildAst()]);
    expect(refs[0]).toBe(id.buildAst());
  }
  const mixed = collection
    .where((user) =>
      AndExpr.of([
        user.id.in([id, 2, id]).buildAst(),
        user.id.notIn([3, id]).buildAst(),
        user.email.like(email).buildAst(),
        user.invitedById.eq(id).buildAst(),
      ]),
    )
    .select('id')
    .prepared.all();
  expect(
    collectOrderedParamRefs(mixed.plan.ast).map((ref) =>
      ref.kind === 'prepared-param-ref' ? ['prepared', ref.name] : ['literal', ref.value],
    ),
  ).toEqual([
    ['prepared', 'id'],
    ['literal', 2],
    ['literal', 3],
    ['prepared', 'email'],
  ]);
});

const wrappers: ReadonlyArray<readonly [string, (expr: AnyExpression) => AnyExpression]> = [
  ['direct', (expr) => expr],
  ['and', (expr) => AndExpr.of([expr])],
  ['or', (expr) => OrExpr.of([expr])],
  ['not', (expr) => new NotExpr(expr)],
  ['null-check', (expr) => NullCheckExpr.isNull(expr)],
  ['cast', (expr) => CastExpr.as(expr, 'boolean')],
  ['function', (expr) => FunctionCallExpr.of('coalesce', [expr, LiteralExpr.of(false)])],
  ['case condition', (expr) => CaseExpr.of([{ condition: expr, value: LiteralExpr.of(true) }])],
  ['case value', (expr) => CaseExpr.of([{ condition: AndExpr.true(), value: expr }])],
  [
    'case else',
    (expr) => CaseExpr.of([{ condition: AndExpr.true(), value: LiteralExpr.of(true) }], expr),
  ],
  [
    'operation self',
    (expr) =>
      new OperationExpr({
        method: 'identity',
        self: expr,
        args: undefined,
        returns: { codecId: 'pg/bool@1', nullable: false },
        lowering: { targetFamily: 'sql', template: 'identity({0})' },
      }),
  ],
  ['aggregate', (expr) => AggregateExpr.max(expr)],
  ['window', (expr) => WindowFuncExpr.rowNumber({ partitionBy: [expr] })],
  [
    'json object',
    (expr) =>
      JsonObjectExpr.fromEntries([
        JsonObjectExpr.entry('value', new NativeJsonValueProjection(expr)),
      ]),
  ],
  ['json array', (expr) => JsonArrayAggExpr.of(new NativeJsonValueProjection(expr))],
  ['list', (expr) => ListExpression.of([expr])],
  ['exists', (expr) => ExistsExpr.exists(select(expr))],
  ['subquery', (expr) => SubqueryExpr.of(select(expr))],
  [
    'derived source',
    (expr) => ExistsExpr.exists(SelectAst.from(DerivedTableSource.as('nested', select(expr)))),
  ],
  [
    'projection',
    (expr) =>
      ExistsExpr.exists(select(AndExpr.true()).withProjection([ProjectionItem.of('value', expr)])),
  ],
  ['having', (expr) => ExistsExpr.exists(select(AndExpr.true()).withHaving(expr))],
  [
    'join',
    (expr) =>
      ExistsExpr.exists(
        select(AndExpr.true()).withJoins([JoinAst.inner(TableSource.named('posts'), expr)]),
      ),
  ],
  [
    'function source',
    (expr) => ExistsExpr.exists(SelectAst.from(FunctionSource.of('unnest', [expr]))),
  ],
  [
    'order',
    (expr) => ExistsExpr.exists(select(AndExpr.true()).withOrderBy([OrderByItem.asc(expr)])),
  ],
];

const scalarSelect = (expr: AnyExpression) =>
  select(AndExpr.true())
    .withProjection([ProjectionItem.of('value', expr)])
    .withLimit(1);
const scalar = (expr: AnyExpression) => SubqueryExpr.of(scalarSelect(expr));

const scalarOperands: ReadonlyArray<readonly [string, AnyExpression]> = [
  ['right operand', BinaryExpr.eq(column, scalar(optional.buildAst()))],
  ['left operand', BinaryExpr.eq(scalar(optional.buildAst()), column)],
  [
    'fixed list',
    BinaryExpr.in(column, ListExpression.of([id.buildAst(), scalar(optional.buildAst())])),
  ],
  [
    'nested result wrappers',
    BinaryExpr.eq(
      column,
      scalar(
        CastExpr.as(
          FunctionCallExpr.of('coalesce', [scalar(optional.buildAst()), id.buildAst()]),
          'int4',
        ),
      ),
    ),
  ],
];

const unrelatedSelect = scalarSelect(id.buildAst())
  .withWhere(NullCheckExpr.isNull(optional.buildAst()))
  .withHaving(NullCheckExpr.isNull(optional.buildAst()))
  .withOrderBy([OrderByItem.asc(optional.buildAst())])
  .withGroupBy([optional.buildAst()])
  .withDistinctOn([optional.buildAst()]);
const unrelatedProjection = ExistsExpr.exists(scalarSelect(optional.buildAst()));
const independentContexts: ReadonlyArray<readonly [string, AnyExpression]> = [
  ['required scalar result', BinaryExpr.eq(column, scalar(id.buildAst()))],
  ['unrelated scalar projection', NullCheckExpr.isNull(scalar(optional.buildAst()))],
  ['EXISTS result', unrelatedProjection],
  ['unrelated SELECT clauses', BinaryExpr.eq(column, SubqueryExpr.of(unrelatedSelect))],
  [
    'source projection',
    BinaryExpr.eq(
      column,
      SubqueryExpr.of(
        scalarSelect(id.buildAst()).withFrom(
          DerivedTableSource.as('nested', scalarSelect(optional.buildAst())),
        ),
      ),
    ),
  ],
  [
    'function source argument',
    BinaryExpr.eq(
      column,
      SubqueryExpr.of(
        scalarSelect(id.buildAst()).withFrom(FunctionSource.of('unnest', [optional.buildAst()])),
      ),
    ),
  ],
  [
    'following sibling',
    AndExpr.of([BinaryExpr.eq(column, scalar(id.buildAst())), unrelatedProjection]),
  ],
  [
    'preceding sibling',
    AndExpr.of([unrelatedProjection, BinaryExpr.eq(column, scalar(id.buildAst()))]),
  ],
  ['EXISTS inside operand', BinaryExpr.eq(unrelatedProjection, LiteralExpr.of(true))],
  ['raw result payload', BinaryExpr.eq(column, scalar(raw(invalid())))],
  ['raw enclosing scalar', raw(BinaryExpr.eq(column, scalar(optional.buildAst())))],
];

describe('scalar-subquery comparison context at compilation', () => {
  it.each(scalarOperands)('prepares nullable %s before execution', (_name, expr) => {
    const { collection, runtime } = createCollectionFor('User');
    const query = collection.where({ toWhereExpr: () => expr }).select('id');
    expect(query.prepared.all().plan.ast).toMatchObject({ where: expr });
    expect(runtime.executions).toEqual([]);
  });
  it.each(independentContexts)('preserves %s', (_name, expr) => {
    const { collection, runtime } = createCollectionFor('User');
    const query = collection.where({ toWhereExpr: () => expr }).select('id');
    const plan = query.prepared.all().plan;
    expect(plan.ast).toBeDefined();
    if (expr.kind === 'binary') expect(plan.ast).toMatchObject({ where: { op: 'eq' } });
    expect(runtime.executions).toEqual([]);
  });
});

describe('structured nullable prepared comparisons', () => {
  it.each([
    ['eq', 'isNotDistinctFrom'],
    ['neq', 'isDistinctFrom'],
  ] as const)('creates nullable %s before binding', (op, normalized) => {
    const comparison = COMPARISON_METHODS_META[op].create(column, { codecId: 'pg/int4@1' });
    expect(comparison(optional)).toEqual(new BinaryExpr(normalized, column, optional.buildAst()));
    expect(comparison(id)).toEqual(new BinaryExpr(op, column, id.buildAst()));
    expect(comparison(null)).toEqual(
      op === 'eq' ? NullCheckExpr.isNull(column) : NullCheckExpr.isNotNull(column),
    );
  });
  it.each(['gt', 'lt', 'gte', 'lte', 'like'] as const)(
    'rejects nullable operands when creating %s',
    (op) => {
      const comparison = COMPARISON_METHODS_META[op].create(column, { codecId: 'pg/int4@1' });
      expect(() => comparison(optional)).toThrow(/nullable prepared parameter/i);
    },
  );
  it.each(['in', 'notIn'] as const)('rejects nullable elements when creating %s', (op) => {
    const comparison = COMPARISON_METHODS_META[op].create(column, { codecId: 'pg/int4@1' });
    expect(() => comparison([id, optional])).toThrow(/nullable prepared parameter/i);
  });
  describe('a list parameter', () => {
    const list = <N extends boolean, E extends boolean>(
      name: string,
      nullable: N,
      elementNullable: E,
    ): Expression<{ codecId: 'pg/int4@1'; nullable: N; many: true; elementNullable: E }> => {
      const ast = PreparedParamRef.of(name, { codecId: 'pg/int4@1', many: true }, nullable);
      return {
        returnType: { codecId: 'pg/int4@1', nullable, many: true, elementNullable },
        buildAst: () => ast,
      };
    };
    const ids = list('ids', false, false);

    it.each([
      ['in', BinaryExpr.in],
      ['notIn', BinaryExpr.notIn],
    ] as const)('is the right operand of %s', (op, build) => {
      const comparison = COMPARISON_METHODS_META[op].create(column, { codecId: 'pg/int4@1' });
      expect(comparison(ids)).toEqual(build(column, ids.buildAst()));
    });

    it.each([
      ['a list that may be null', list('maybeIds', true, false)],
      ['a list whose elements may be null', list('idsWithNulls', false, true)],
    ])('refuses %s with ORM.FILTER_UNSUPPORTED', (_case, parameter) => {
      const comparison = COMPARISON_METHODS_META.in.create(column, { codecId: 'pg/int4@1' });
      expect(() => comparison(parameter)).toThrow(
        expect.objectContaining({ code: 'ORM.FILTER_UNSUPPORTED' }),
      );
    });

    it.each(['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'like'] as const)(
      'refuses a list parameter in %s with ORM.FILTER_UNSUPPORTED',
      (op) => {
        const comparison = COMPARISON_METHODS_META[op].create(column, { codecId: 'pg/int4@1' });
        expect(() => comparison(ids)).toThrow(
          expect.objectContaining({
            code: 'ORM.FILTER_UNSUPPORTED',
            meta: { parameter: 'ids', op },
          }),
        );
      },
    );

    it.each(['in', 'notIn'] as const)(
      'refuses an expression of one value in %s with ORM.FILTER_UNSUPPORTED',
      (op) => {
        const comparison = COMPARISON_METHODS_META[op].create(column, { codecId: 'pg/int4@1' });
        expect(() => comparison(id)).toThrow(
          expect.objectContaining({ code: 'ORM.FILTER_UNSUPPORTED', meta: { op } }),
        );
      },
    );

    it('names the parameter when refusing one whose elements may be null', () => {
      const comparison = COMPARISON_METHODS_META.notIn.create(column, { codecId: 'pg/int4@1' });
      expect(() => comparison(list('idsWithNulls', false, true))).toThrow(
        expect.objectContaining({
          code: 'ORM.FILTER_UNSUPPORTED',
          message: expect.stringContaining('"idsWithNulls"'),
          meta: { op: 'notIn', parameter: 'idsWithNulls' },
        }),
      );
    });

    it('refuses a list expression that does not say whether its elements may be null, without naming a parameter', () => {
      const tags = ColumnRef.of('users', 'tags');
      const unstated: Expression<{ codecId: 'pg/int4@1'; nullable: false; many: true }> = {
        returnType: { codecId: 'pg/int4@1', nullable: false, many: true },
        buildAst: () => tags,
      };
      const comparison = COMPARISON_METHODS_META.notIn.create(column, { codecId: 'pg/int4@1' });
      expect(() => comparison(unstated)).toThrow(
        expect.objectContaining({
          code: 'ORM.FILTER_UNSUPPORTED',
          message:
            'ORM notIn does not take a list expression whose elements may be null: a null element makes notIn exclude every row',
          meta: { op: 'notIn' },
        }),
      );
    });

    it.each(['in', 'notIn'] as const)(
      'refuses a list parameter as one item of a fixed list in %s',
      (op) => {
        const comparison = COMPARISON_METHODS_META[op].create(column, { codecId: 'pg/int4@1' });
        expect(() => comparison([1, ids])).toThrow(
          expect.objectContaining({
            code: 'ORM.FILTER_UNSUPPORTED',
            meta: { parameter: 'ids', op },
          }),
        );
      },
    );

    it('refuses a list field on the left with ORM.FILTER_UNSUPPORTED', () => {
      const comparison = COMPARISON_METHODS_META.notIn.create(ColumnRef.of('tags', 'ids'), {
        codecId: 'pg/int4@1',
        many: true,
      });
      expect(() => comparison(ids)).toThrow(
        expect.objectContaining({ code: 'ORM.FILTER_UNSUPPORTED' }),
      );
    });

    it('reaches a relation filter as one slot', () => {
      const { collection } = createCollectionFor('User');
      const description = collection
        .where((user) => user.posts.some((post) => post.id.in(ids)))
        .select('id')
        .prepared.all();
      expect(collectOrderedParamRefs(description.plan.ast)).toEqual([ids.buildAst()]);
    });
  });
  it('creates null-safe shorthand equality before binding', () => {
    expect(
      shorthandToWhereExpr(
        getTestContext(),
        'public',
        'User',
        { id: optional },
        createCollectionTables(getTestContext().contract, 'public', 'User').root,
      ),
    ).toEqual(new BinaryExpr('isNotDistinctFrom', column, optional.buildAst()));
  });
  it.each(['eq', 'neq'] as const)('preserves explicitly authored %s', (op) => {
    for (const [left, right] of [
      [column, optional.buildAst()],
      [optional.buildAst(), column],
    ] as const) {
      const result = bindWhereExpr(
        contract,
        new BinaryExpr(op, left, right),
        publicTables('users'),
      );
      expect(result).toEqual(new BinaryExpr(op, left, right));
      expect(bindWhereExpr(contract, result, publicTables('users'))).toEqual(result);
    }
  });
  it.each(wrappers)('preserves explicit equality inside %s', (_name, wrap) => {
    expect(bindWhereExpr(contract, wrap(invalid()), publicTables('users'))).toBeDefined();
  });
  it.each(['gt', 'lt', 'gte', 'lte', 'like', 'in', 'notIn'] as const)(
    'preserves explicitly authored %s',
    (op) => {
      const expr = new BinaryExpr(op, column, optional.buildAst());
      expect(bindWhereExpr(contract, expr, publicTables('users'))).toEqual(expr);
    },
  );
  it('preserves structured operands and leaves raw payloads opaque', () => {
    expect(
      bindWhereExpr(
        contract,
        BinaryExpr.eq(column, CastExpr.as(optional.buildAst(), 'int4')),
        publicTables('users'),
      ),
    ).toMatchObject({ op: 'eq' });
    const opaque = raw(invalid());
    expect(bindWhereExpr(contract, opaque, publicTables('users'))).toBe(opaque);
    expect(
      bindWhereExpr(
        contract,
        BinaryExpr.eq(raw(optional.buildAst()), id.buildAst()),
        publicTables('users'),
      ),
    ).toBeDefined();
    expect(
      bindWhereExpr(
        contract,
        BinaryExpr.eq(raw(optional.buildAst()), optional.buildAst()),
        publicTables('users'),
      ),
    ).toMatchObject({ op: 'eq' });
    expect(
      bindWhereExpr(contract, NullCheckExpr.isNull(optional.buildAst()), publicTables('users')),
    ).toBeDefined();
  });
  it('preserves structured ToWhereExpr operators during compilation', () => {
    const { collection, runtime } = createCollectionFor('User');
    const query = collection
      .where({ toWhereExpr: () => CastExpr.as(invalid(), 'boolean') })
      .select('id');
    expect(query.prepared.all().plan.ast).toMatchObject({
      where: { kind: 'cast', expr: { op: 'eq' } },
    });
    expect(runtime.executions).toEqual([]);
  });
  it('accepts nullable equality through shorthand, callbacks, first and relation/include paths', () => {
    const { collection, runtime } = createCollectionFor('User');
    const unchecked = optional;
    const attempts = [
      () => collection.where({ invitedById: unchecked }).select('id').prepared.all(),
      () =>
        collection
          .where((user) => user.invitedById.eq(unchecked))
          .select('id')
          .prepared.all(),
      () => collection.select('id').prepared.first({ id: unchecked }),
      () => collection.select('id').prepared.first((user) => user.id.eq(unchecked)),
      () =>
        collection
          .where((user) => user.posts.some({ id: unchecked }))
          .select('id')
          .prepared.all(),
      () =>
        collection
          .include('posts', (posts) => posts.where({ id: unchecked }).select('id'))
          .select('id')
          .prepared.all(),
    ];
    for (const attempt of attempts) expect(attempt().plan.ast).toBeDefined();
    expect(runtime.executions).toEqual([]);
  });
  it('retains literal null semantics and nullable columns with required refs', () => {
    const { collection } = createCollectionFor('User');
    const description = collection
      .where({ invitedById: null })
      .where((user) => user.invitedById.eq(id))
      .select('id')
      .prepared.all();
    expect(collectOrderedParamRefs(description.plan.ast)).toEqual([id.buildAst()]);
    expect(description.plan.ast).toMatchObject({
      where: {
        kind: 'and',
        exprs: [
          { kind: 'null-check', isNull: true },
          { kind: 'binary', op: 'eq' },
        ],
      },
    });
  });
});
