import {
  ColumnRef,
  collectOrderedParamRefs,
  DerivedTableSource,
  OrderByItem,
  ParamRef,
  PreparedParamRef,
  ProjectionItem,
  type SelectAst,
  SubqueryExpr,
  TableSource,
} from '@internal/sql-relational-core/ast';
import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { POLYMORPHIC_DISCRIMINATOR_ALIAS } from '../src/collection-contract';
import {
  collectionSelectAst,
  collectionSelectWithIncludesAst,
  compileSelectWithIncludes,
} from '../src/query-plan-select';
import { Find } from '../src/statement-graph/find';
import { baseContract, createCollectionFor } from './collection-fixtures';
import {
  buildMixedPolyContract,
  buildStiPolyContract,
  getTestAggregates,
  relationInclude,
  tableSpecState,
} from './helpers';

function expectSelect(ast: unknown): SelectAst {
  if (typeof ast !== 'object' || ast === null || !('kind' in ast) || ast.kind !== 'select') {
    throw new Error('Expected SelectAst');
  }
  return ast as SelectAst;
}

describe('paginate before correlated includes', () => {
  it('wraps the base query in a derived table when offset and includes are both set', () => {
    const { collection } = createCollectionFor('User');
    const query = collection
      .where({ name: 'Alice' })
      .orderBy((u) => u.id.asc())
      .limit(50)
      .offset(400)
      .include('posts', (p) => p.where({ title: 'Hello' }));

    const plan = compileSelectWithIncludes(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      query.state,
    );
    const ast = expectSelect(plan.ast);

    expect(ast).toMatchObject({
      from: {
        kind: 'derived-table-source',
        alias: 'users',
        query: {
          limit: 50,
          offset: 400,
          where: expect.anything(),
          orderBy: [expect.anything()],
        },
      },
      limit: undefined,
      offset: undefined,
      where: undefined,
      orderBy: [expect.anything()],
    });
    expect(ast.projection.some((item) => item.expr instanceof SubqueryExpr)).toBe(true);
    expect(plan.params).toEqual(['Alice', 'Hello']);
  });

  it('wraps prepared pagination queries using PreparedParamRef and aligns parameter slots', () => {
    const { collection } = createCollectionFor('User');
    const takeRef = PreparedParamRef.of('take', { codecId: 'pg/int4@1' });
    const skipRef = PreparedParamRef.of('skip', { codecId: 'pg/int4@1' });
    const take: Expression<{ codecId: 'pg/int4@1'; nullable: false }> = {
      returnType: { codecId: 'pg/int4@1', nullable: false },
      buildAst: () => takeRef,
    };
    const skip: Expression<{ codecId: 'pg/int4@1'; nullable: false }> = {
      returnType: { codecId: 'pg/int4@1', nullable: false },
      buildAst: () => skipRef,
    };

    const description = collection
      .where({ name: 'Alice' })
      .orderBy((u) => u.id.asc())
      .limit(take)
      .offset(skip)
      .include('posts', (p) => p.where({ title: 'Hello' }).select('id'))
      .select('id')
      .prepared.all();

    expect(description.plan.ast).toMatchObject({
      from: {
        kind: 'derived-table-source',
        alias: 'users',
        query: { limit: takeRef, offset: skipRef },
      },
      limit: undefined,
      offset: undefined,
    });
    const refs = collectOrderedParamRefs(description.plan.ast);
    expect(refs.map((r) => (r instanceof PreparedParamRef ? r.name : r.value))).toEqual([
      'Alice',
      'take',
      'skip',
      'Hello',
    ]);
  });

  it('projects root model columns inside the derived table for narrow select omitting orderBy and FK columns', () => {
    const { collection } = createCollectionFor('User');
    const query = collection
      .select('name')
      .orderBy((u) => u.id.asc())
      .limit(10)
      .offset(20)
      .include('posts');

    const ast = collectionSelectWithIncludesAst(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      query.state,
    );

    expect(ast.from).toBeInstanceOf(DerivedTableSource);
    const derived = ast.from as DerivedTableSource;
    expect(derived.query.projection.map((p) => p.alias)).toContain('id');
    expect(ast.projection.map((p) => p.alias)).toEqual(['name', 'posts']);
  });

  it('threads unmapped row-identity columns through the derived table via Find.withReturning', () => {
    const { collection } = createCollectionFor('User');
    const query = collection
      .select('name')
      .orderBy((u) => u.id.asc())
      .limit(1)
      .offset(2)
      .include('posts');

    const ast = collectionSelectWithIncludesAst(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      query.state,
    );
    const unmappedPk = ProjectionItem.of('__pk', ColumnRef.of('users', 'unmapped_pk'));
    const updated = new Find(ast).withReturning([unmappedPk]);

    expect(updated.ast.from).toBeInstanceOf(DerivedTableSource);
    const derived = updated.ast.from as DerivedTableSource;
    expect(derived.query.projection.map((p) => p.alias)).toContain('__pk');
    expect(updated.ast.projection.map((p) => p.alias)).toContain('__pk');
  });

  it('keeps flat TableSource when offset is absent or zero, or when there are no includes', () => {
    const { collection } = createCollectionFor('User');
    const noOffset = collection
      .orderBy((u) => u.id.asc())
      .limit(50)
      .include('posts');
    const zeroOffset = collection
      .orderBy((u) => u.id.asc())
      .limit(50)
      .offset(0)
      .include('posts');
    const noIncludes = collection
      .orderBy((u) => u.id.asc())
      .limit(50)
      .offset(400);

    const astNoOffset = collectionSelectWithIncludesAst(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      noOffset.state,
    );
    const astZeroOffset = collectionSelectWithIncludesAst(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      zeroOffset.state,
    );
    const astNoIncludes = collectionSelectAst(baseContract, collection.modelName, noIncludes.state);

    expect({
      noOffsetFrom: astNoOffset.from,
      zeroOffsetFrom: astZeroOffset.from,
      noIncludesFrom: astNoIncludes.from,
    }).toEqual({
      noOffsetFrom: expect.any(TableSource),
      zeroOffsetFrom: expect.any(TableSource),
      noIncludesFrom: expect.any(TableSource),
    });
  });

  it('skips pagination wrap when distinctOn, distinct, or non-root orderBy is present', () => {
    const { collection } = createCollectionFor('User');
    const withDistinctOn = collection
      .orderBy((u) => u.id.asc())
      .distinctOn('id')
      .limit(10)
      .offset(20)
      .include('posts');
    const withDistinct = collection
      .distinct('id')
      .orderBy((u) => u.id.asc())
      .limit(10)
      .offset(20)
      .include('posts');
    const withNonRootOrder = collection.limit(10).offset(20).include('posts');
    const nonRootOrderState = {
      ...withNonRootOrder.state,
      orderBy: [OrderByItem.asc(ParamRef.of(1))],
    };

    const astDistinctOn = collectionSelectWithIncludesAst(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      withDistinctOn.state,
    );
    const astDistinct = collectionSelectWithIncludesAst(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      withDistinct.state,
    );
    const astNonRootOrder = collectionSelectWithIncludesAst(
      baseContract,
      getTestAggregates(),
      collection.modelName,
      nonRootOrderState,
    );

    expect({
      distinctOn: { from: astDistinctOn.from, offset: astDistinctOn.offset },
      distinct: { from: astDistinct.from, offset: astDistinct.offset },
      nonRootOrder: { from: astNonRootOrder.from, offset: astNonRootOrder.offset },
    }).toMatchObject({
      distinctOn: { from: { kind: 'table-source' }, offset: 20 },
      distinct: { from: { kind: 'derived-table-source' }, offset: 20 },
      nonRootOrder: { from: { kind: 'table-source' }, offset: 20 },
    });
  });

  it('skips wrapping for MTI polymorphic queries with joins while wrapping STI polymorphic queries', () => {
    const mtiContract = buildMixedPolyContract();
    const mtiState = tableSpecState(mtiContract, 'tasks', {
      orderBy: [OrderByItem.asc(ColumnRef.of('tasks', 'id'))],
      limit: 5,
      offset: 10,
      includes: [relationInclude(mtiContract, 'Task', 'subtasks')],
    });
    const mtiAst = collectionSelectWithIncludesAst(
      mtiContract,
      getTestAggregates(),
      'Task',
      mtiState,
    );
    expect(mtiAst).toMatchObject({
      from: { kind: 'table-source' },
      offset: 10,
    });
    expect((mtiAst.joins ?? []).length).toBeGreaterThan(0);

    const stiContract = buildStiPolyContract();
    const stiState = tableSpecState(stiContract, 'users', {
      selectedFields: ['id', 'role'],
      orderBy: [OrderByItem.asc(ColumnRef.of('users', 'id'))],
      limit: 5,
      offset: 10,
      includes: [relationInclude(stiContract, 'User', 'posts')],
    });
    const stiAst = collectionSelectWithIncludesAst(
      stiContract,
      getTestAggregates(),
      'User',
      stiState,
    );
    expect(stiAst).toMatchObject({
      from: {
        kind: 'derived-table-source',
        query: { limit: 5, offset: 10 },
      },
      offset: undefined,
    });
    expect(stiAst.projection.map((p) => p.alias)).toContain(POLYMORPHIC_DISCRIMINATOR_ALIAS);
  });
});
