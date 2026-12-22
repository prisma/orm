import {
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  ExistsExpr,
  type InsertAst,
  LiteralExpr,
  ParamRef,
  type SelectAst,
} from '@internal/sql-relational-core/ast';
import { activitySource } from '@internal/sql-runtime';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it, vi } from 'vitest';
import { Collection } from '../src/collection';
import { withoutCapabilityKeys, withReturningCapability } from './collection-fixtures';
import {
  buildMixedPolyContract,
  buildStiPolyContract,
  createMockRuntime,
  getTestContext,
  isSelectAst,
  stubActivitySource,
} from './helpers';

function collectColumnRefs(expr: AnyExpression | undefined): ColumnRef[] {
  if (!expr) return [];
  if (expr instanceof ColumnRef) return [expr];
  const refs: ColumnRef[] = [];
  const visit = (value: unknown): void => {
    if (value instanceof ColumnRef) {
      refs.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item);
    } else if (value && typeof value === 'object' && 'kind' in value) {
      refs.push(...collectColumnRefs(value as AnyExpression));
    }
  };
  for (const value of Object.values(expr as unknown as Record<string, unknown>)) {
    visit(value);
  }
  return refs;
}

function expectSelectWithFeatureJoin(ast: unknown): asserts ast is SelectAst {
  expect(isSelectAst(ast)).toBe(true);
  if (!isSelectAst(ast)) return;
  expect(
    ast.joins?.some(
      (join) => join.source.kind === 'table-source' && join.source.name === 'features',
    ),
  ).toBe(true);
}

function expectExistsWithFeatureJoin(expr: AnyExpression | undefined): ExistsExpr {
  expect(expr).toBeInstanceOf(ExistsExpr);
  if (!(expr instanceof ExistsExpr)) {
    throw new Error('Expected an EXISTS expression');
  }
  expect(
    expr.subquery.joins?.some(
      (join) => join.source.kind === 'table-source' && join.source.name === 'features',
    ),
  ).toBe(true);
  return expr;
}

// The mixed poly contract is patched in at runtime, so Project/tasks are
// absent from the static Models type. This minimal surface lets the runtime
// test drive include('tasks', t => t.variant('bug')) and read the resulting
// nested state without a static contract for the patched models.
interface PolyVariantRefinement {
  variant(value: string): PolyVariantRefinement;
}
interface PolyParent {
  include(
    relation: 'tasks',
    refine?: (collection: PolyVariantRefinement) => PolyVariantRefinement,
  ): { state: { includes: { nested: { variantValue?: string } }[] } };
}

interface FeaturePredicateField {
  gt(value: number): unknown;
}

interface FeaturePredicateRelation {
  some(): unknown;
}

interface FeaturePredicate {
  priority: FeaturePredicateField;
  assignee: FeaturePredicateRelation;
}

interface FeatureCountCollection {
  where(predicate: (task: FeaturePredicate) => unknown): FeatureCountCollection;
  include(relation: 'assignee'): FeatureCountCollection;
  updateAndCount(data: { title: string }): Promise<number>;
  deleteAll(): { toArray(): Promise<Record<string, unknown>[]> };
  deleteAndCount(): Promise<number>;
}

interface MixedPolyCountCollection {
  variant(value: 'feature'): FeatureCountCollection;
}

function createPolyCollection() {
  const contract = buildStiPolyContract();
  const baseContext = getTestContext();
  const context = { ...baseContext, contract };
  const runtime = createMockRuntime();
  const collection = new Collection({ runtime, context }, 'User', { namespaceId: 'public' });
  return { collection, runtime, contract };
}

describe('Collection.variant()', () => {
  it('adds a discriminator filter to state', () => {
    const { collection } = createPolyCollection();
    const narrowed = collection.variant('admin' as never);
    expect(narrowed.state.filters).toHaveLength(1);
    const filter = narrowed.state.filters[0];
    expect(filter).toBeInstanceOf(BinaryExpr);
    const binExpr = filter as BinaryExpr;
    expect(binExpr.left).toBeInstanceOf(ColumnRef);
    expect((binExpr.left as ColumnRef).column).toBe('kind');
    expect(binExpr.right).toEqual(ParamRef.of('admin', { codec: { codecId: 'pg/text@1' } }));
  });

  it('sets variantValue on state', () => {
    const { collection } = createPolyCollection();
    const narrowed = collection.variant('regular' as never);
    expect(narrowed.state.variantValue).toBe('regular');
  });

  it('throws when a variant is already selected', () => {
    const { collection } = createPolyCollection();
    const admins = collection.variant('admin' as never);

    expect(() => admins.variant('regular' as never)).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'variant("regular") cannot be called on a collection of "Admin", which is already narrowed to the variant "admin" of model "User"; use it as it is, or call variant() on "User"',
        meta: {
          method: 'variant',
          model: 'Admin',
          variant: 'admin',
          variantModel: 'Admin',
          selectedValue: 'admin',
          reason: 'variant-already-selected',
        },
      }),
    );
  });

  it('throws when the model has no discriminator', () => {
    const baseContext = getTestContext();
    const runtime = createMockRuntime();
    const collection = new Collection({ runtime, context: baseContext }, 'User', {
      namespaceId: 'public',
    });
    expect(() => collection.variant('admin' as never)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'variant("admin") cannot narrow model "User": it declares no discriminator values',
        meta: {
          method: 'variant',
          argument: 'value',
          model: 'User',
          value: 'admin',
          declaredValues: [],
        },
      }),
    );
  });

  it('throws for an undeclared discriminator value', () => {
    const { collection } = createPolyCollection();
    const variantModelName = 'Admin';
    expect(() => collection.variant(variantModelName as never)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'variant("Admin") cannot narrow model "User": the declared discriminator values are "admin", "regular"',
        meta: {
          method: 'variant',
          argument: 'value',
          model: 'User',
          value: 'Admin',
          declaredValues: ['admin', 'regular'],
        },
      }),
    );
  });

  it('preserves non-variant filters when chaining variants', () => {
    const { collection } = createPolyCollection();
    const withWhere = collection.where({ name: 'Alice' } as never);
    const narrowed = withWhere.variant('admin' as never);

    expect(narrowed.state.filters).toHaveLength(2);
    const variantFilter = narrowed.state.filters[1] as BinaryExpr;
    expect((variantFilter.left as ColumnRef).column).toBe('kind');
  });

  it('keeps a discriminator where() written before variant()', () => {
    const { collection } = createPolyCollection();
    const withWhere = collection.where({ kind: 'regular' } as never);
    const narrowed = withWhere.variant('admin' as never);

    expect(narrowed.state.filters).toEqual([
      ...withWhere.state.filters,
      BinaryExpr.eq(
        ColumnRef.of('users', 'kind'),
        ParamRef.of('admin', { codec: { codecId: 'pg/text@1' } }),
      ),
    ]);
    expect(withWhere.state.filters).toHaveLength(1);
  });
});

describe('STI polymorphic query pipeline', () => {
  it('base query maps mixed-variant rows into variant-specific shapes', async () => {
    const { collection, runtime } = createPolyCollection();
    runtime.setNextResults([
      [
        { id: 1, name: 'Alice', email: 'a@x', kind: 'admin', role: 'superadmin', plan: null },
        { id: 2, name: 'Bob', email: 'b@x', kind: 'regular', role: null, plan: 'free' },
      ],
    ]);

    const rows = await collection.all().toArray();

    expect(rows).toHaveLength(2);
    const admin = rows[0]!;
    expect(admin).toEqual({
      id: 1,
      name: 'Alice',
      email: 'a@x',
      kind: 'admin',
      role: 'superadmin',
    });
    expect(admin).not.toHaveProperty('plan');

    const regular = rows[1]!;
    expect(regular).toEqual({
      id: 2,
      name: 'Bob',
      email: 'b@x',
      kind: 'regular',
      plan: 'free',
    });
    expect(regular).not.toHaveProperty('role');
  });

  it('variant query maps all rows with the specified variant shape', async () => {
    const { collection, runtime } = createPolyCollection();
    runtime.setNextResults([
      [{ id: 1, name: 'Alice', email: 'a@x', kind: 'admin', role: 'superadmin', plan: null }],
    ]);

    const rows = await (collection.variant('admin' as never) as typeof collection).all().toArray();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      id: 1,
      name: 'Alice',
      email: 'a@x',
      kind: 'admin',
      role: 'superadmin',
    });
    expect(rows[0]).not.toHaveProperty('plan');
  });
});

function createMixedPolyCollection() {
  const contract = buildMixedPolyContract();
  const baseContext = getTestContext();
  const context = { ...baseContext, contract };
  const runtime = createMockRuntime();
  const collection = new Collection({ runtime, context }, 'Task', { namespaceId: 'public' });
  return { collection, runtime };
}

describe('Mixed STI+MTI polymorphic query pipeline', () => {
  it('base query maps Bug (STI) and Feature (MTI) rows to variant-specific shapes', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextResults([
      [
        { id: 1, title: 'Crash', type: 'bug', severity: 'critical', features__priority: null },
        { id: 2, title: 'Dark mode', type: 'feature', severity: null, features__priority: 1 },
      ],
    ]);

    const rows = await collection.all().toArray();

    expect(rows).toHaveLength(2);

    const bug = rows[0]!;
    expect(bug).toEqual({ id: 1, title: 'Crash', type: 'bug', severity: 'critical' });
    expect(bug).not.toHaveProperty('priority');

    const feature = rows[1]!;
    expect(feature).toEqual({ id: 2, title: 'Dark mode', type: 'feature', priority: 1 });
    expect(feature).not.toHaveProperty('severity');
  });

  it('variant("bug") query maps Bug STI rows only', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextResults([[{ id: 1, title: 'Crash', type: 'bug', severity: 'critical' }]]);

    const rows = await (collection.variant('bug' as never) as typeof collection).all().toArray();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ id: 1, title: 'Crash', type: 'bug', severity: 'critical' });
  });

  it('variant("feature") query maps Feature MTI rows only', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 2, title: 'Dark mode', type: 'feature', features__priority: 1 }],
    ]);

    const rows = await (collection.variant('feature' as never) as typeof collection)
      .all()
      .toArray();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ id: 2, title: 'Dark mode', type: 'feature', priority: 1 });
  });

  it('where() binds an expression on an MTI variant table with the variant column codec', () => {
    const { collection } = createMixedPolyCollection();

    const filtered = collection.where(
      BinaryExpr.gte(ColumnRef.of('features', 'priority'), LiteralExpr.of(3)),
    );

    expect(filtered.state.filters).toEqual([
      BinaryExpr.gte(
        ColumnRef.of('features', 'priority'),
        ParamRef.of(3, { codec: { codecId: 'pg/int4@1' } }),
      ),
    ]);
  });

  it('first() after variant("feature") resolves the MTI variant field against the variant table', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 2, title: 'Dark mode', type: 'feature', features__priority: 7 }],
    ]);

    // first()'s predicate is variant-aware like where()'s: under variant('feature')
    // the runtime accessor exposes the MTI variant field `priority`, resolved
    // against the `features` variant table. The patched Task model is absent
    // from the static type, so the predicate field is reached via `never`.
    const narrowed = collection.variant('feature' as never) as typeof collection;
    const row = await narrowed.first(((task: Record<string, { gte(value: number): unknown }>) =>
      task['priority']!.gte(3)) as never);

    expect(row).toEqual({ id: 2, title: 'Dark mode', type: 'feature', priority: 7 });

    const ast = runtime.executions[0]!.plan.ast;
    expect(isSelectAst(ast)).toBe(true);
    const featurePriorityRefs = isSelectAst(ast)
      ? collectColumnRefs(ast.where).filter(
          (ref) => ref.table === 'features' && ref.column === 'priority',
        )
      : [];
    expect(featurePriorityRefs).toHaveLength(1);
  });

  it('orderBy after variant("feature") resolves the MTI variant field against the variant table', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 2, title: 'Dark mode', type: 'feature', features__priority: 7 }],
    ]);

    // orderBy's selector is variant-aware like where()'s/first()'s: under
    // variant('feature') the runtime accessor exposes the MTI variant field
    // `priority`, resolved against the `features` variant table. The patched
    // Task model is absent from the static type, so the field is reached via
    // `never`.
    const narrowed = collection.variant('feature' as never) as typeof collection;
    await narrowed
      .orderBy(((task: Record<string, { desc(): unknown }>) => task['priority']!.desc()) as never)
      .all();

    const ast = runtime.executions[0]!.plan.ast;
    expect(isSelectAst(ast)).toBe(true);
    const orderRefs = isSelectAst(ast)
      ? (ast.orderBy ?? []).flatMap((item) => collectColumnRefs(item.expr))
      : [];
    expect(orderRefs).toEqual([ColumnRef.of('features', 'priority')]);
    expect(isSelectAst(ast) ? ast.orderBy?.[0]?.dir : undefined).toBe('desc');
  });

  it('orderBy after variant("feature") keeps base fields qualified against the base table', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 2, title: 'Dark mode', type: 'feature', features__priority: 7 }],
    ]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    await narrowed
      .orderBy(((task: Record<string, { asc(): unknown }>) => task['title']!.asc()) as never)
      .all();

    const ast = runtime.executions[0]!.plan.ast;
    const orderRefs = isSelectAst(ast)
      ? (ast.orderBy ?? []).flatMap((item) => collectColumnRefs(item.expr))
      : [];
    expect(orderRefs).toEqual([ColumnRef.of('tasks', 'title')]);
  });

  it('orderBy without a variant resolves fields against the base table', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 2, title: 'Dark mode', type: 'feature', features__priority: 7 }],
    ]);

    await collection
      .orderBy(((task: Record<string, { asc(): unknown }>) => task['title']!.asc()) as never)
      .all();

    const ast = runtime.executions[0]!.plan.ast;
    const orderRefs = isSelectAst(ast)
      ? (ast.orderBy ?? []).flatMap((item) => collectColumnRefs(item.expr))
      : [];
    expect(orderRefs).toEqual([ColumnRef.of('tasks', 'title')]);
  });

  it('variant() on a polymorphic-target include refinement sets nested variantValue', () => {
    const contract = buildMixedPolyContract();
    const context = { ...getTestContext(), contract };
    const runtime = createMockRuntime();
    const projects = new Collection({ runtime, context }, 'Project', {
      namespaceId: 'public',
    }) as unknown as PolyParent;

    const refined = projects.include('tasks', (tasks) => tasks.variant('bug'));

    expect(refined.state.includes[0]?.nested.variantValue).toBe('bug');
  });

  it('include of a polymorphic-target relation without refinement leaves variantValue unset', () => {
    const contract = buildMixedPolyContract();
    const context = { ...getTestContext(), contract };
    const runtime = createMockRuntime();
    const projects = new Collection({ runtime, context }, 'Project', {
      namespaceId: 'public',
    }) as unknown as PolyParent;

    const included = projects.include('tasks');

    expect(included.state.includes[0]?.nested.variantValue).toBeUndefined();
  });

  it('updateAndCount after variant("feature") scopes MTI scalar predicates through the write subquery', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextStats([{ affectedRows: 1 }]);

    const mixedPoly = blindCast<
      MixedPolyCountCollection,
      'mixed poly test contract patches Task variants outside the static fixture type'
    >(collection);
    const count = await mixedPoly
      .variant('feature')
      .where((task) => task.priority.gt(1))
      .updateAndCount({ title: 'Queued' });

    expect(count).toBe(1);
    expect(runtime.executions).toHaveLength(1);
    expect(runtime.executions[0]?.operation).toBe('execute');

    const writeAst = runtime.executions[0]!.plan.ast;
    expect(writeAst.kind).toBe('update');
    if (writeAst.kind !== 'update') {
      throw new Error('Expected an UPDATE plan');
    }
    const exists = expectExistsWithFeatureJoin(writeAst.where);
    expect(
      collectColumnRefs(exists.subquery.where).filter(
        (ref) => ref.table === 'features' && ref.column === 'priority',
      ),
    ).toHaveLength(1);
  });

  it('deleteAndCount after variant("feature") scopes MTI relation predicates through the write subquery', async () => {
    const { collection, runtime } = createMixedPolyCollection();
    runtime.setNextStats([{ affectedRows: 1 }]);

    const mixedPoly = blindCast<
      MixedPolyCountCollection,
      'mixed poly test contract patches Task variants outside the static fixture type'
    >(collection);
    const count = await mixedPoly
      .variant('feature')
      .where((task) => task.assignee.some())
      .deleteAndCount();

    expect(count).toBe(1);
    expect(runtime.executions).toHaveLength(1);
    expect(runtime.executions[0]?.operation).toBe('execute');

    const writeAst = runtime.executions[0]!.plan.ast;
    expect(writeAst.kind).toBe('delete');
    if (writeAst.kind !== 'delete') {
      throw new Error('Expected a DELETE plan');
    }
    const exists = expectExistsWithFeatureJoin(writeAst.where);
    expect(
      collectColumnRefs(exists.subquery.where).filter(
        (ref) => ref.table === 'features' && ref.column === 'assignee_id',
      ),
    ).toHaveLength(1);
  });

  it('deleteAll with includes after variant("feature") scopes MTI predicates through the write subquery', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([[{ id: 1 }], [{ id: 1 }]]);

    const mixedPoly = blindCast<
      MixedPolyCountCollection,
      'mixed poly test contract patches Task variants outside the static fixture type'
    >(collection);
    const rows = await mixedPoly
      .variant('feature')
      .where((task) => task.priority.gt(1))
      .include('assignee')
      .deleteAll()
      .toArray();

    expect(rows).toEqual([{ id: 1, assignee: null }]);
    expect(runtime.executions).toHaveLength(2);
    expectSelectWithFeatureJoin(runtime.executions[0]!.plan.ast);

    const writeAst = runtime.executions[1]!.plan.ast;
    expect(writeAst.kind).toBe('delete');
    if (writeAst.kind !== 'delete') {
      throw new Error('Expected a DELETE plan');
    }
    const { where } = writeAst;
    expect(where).toBeInstanceOf(AndExpr);
    const [condition, keys] = where instanceof AndExpr ? where.exprs : [];
    const exists = expectExistsWithFeatureJoin(condition);
    expect(
      collectColumnRefs(exists.subquery.where).filter(
        (ref) => ref.table === 'features' && ref.column === 'priority',
      ),
    ).toHaveLength(1);
    expect(keys).toBeDefined();
  });
});

function createReturningMixedPolyCollection() {
  const contract = withReturningCapability(buildMixedPolyContract());
  const baseContext = getTestContext();
  const context = { ...baseContext, contract };
  const runtime = createMockRuntime();
  const collection = new Collection({ runtime, context }, 'Task', { namespaceId: 'public' });
  return { collection, runtime, contract };
}

describe('STI variant create (discriminator auto-injection)', () => {
  it('injects discriminator column/value into INSERT for STI variant', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([[{ id: 1, title: 'Crash', type: 'bug', severity: 'critical' }]]);

    const narrowed = collection.variant('bug' as never) as typeof collection;
    await narrowed.createAll([{ title: 'Crash', severity: 'critical' } as never]).toArray();

    const execution = runtime.executions[0]!;
    const ast = execution.plan.ast as InsertAst;
    expect(ast.kind).toBe('insert');

    const firstRow = ast.rows![0]!;
    const typeParam = firstRow['type'];
    expect(typeParam).toBeDefined();
    expect(typeParam!.kind).toBe('param-ref');
    expect((typeParam as { value: unknown }).value).toBe('bug');
  });

  it('maps variant fields through merged base+variant column map', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 1, title: 'Crash', type: 'bug', severity: 'critical', assignee_id: 7 }],
    ]);

    const narrowed = collection.variant('bug' as never) as typeof collection;
    const rows = await narrowed
      .createAll([{ title: 'Crash', severity: 'critical', assigneeId: 7 } as never])
      .toArray();

    const execution = runtime.executions[0]!;
    const ast = execution.plan.ast as InsertAst;
    const firstRow = ast.rows![0]!;

    expect(firstRow['title']).toBeDefined();
    expect(firstRow['severity']).toBeDefined();
    expect(firstRow['assignee_id']).toBeDefined();
    expect(firstRow['type']).toBeDefined();
    expect(rows).toEqual([
      { id: 1, title: 'Crash', type: 'bug', severity: 'critical', assigneeId: 7 },
    ]);
  });
});

describe('MTI variant mutation guards', () => {
  it('createAndCount() throws for MTI variants', async () => {
    const { collection } = createReturningMixedPolyCollection();
    const narrowed = collection.variant('feature' as never) as typeof collection;
    await expect(
      narrowed.createAndCount([{ title: 'X', priority: 1 } as never]),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/createAndCount\(\) is not supported for MTI variant/),
      meta: {
        method: 'createAndCount()',
        model: 'Feature',
        variant: 'feature',
        variantModel: 'Feature',
        reason: 'mti-variant',
      },
    });
  });

  it('create() and createAll() of a variant stored in its own table name themselves without returning', async () => {
    const contract = withoutCapabilityKeys(buildMixedPolyContract(), ['returning']);
    const context = { ...getTestContext(), contract };
    const features = new Collection({ runtime: createMockRuntime(), context }, 'Task', {
      namespaceId: 'public',
    }).variant('feature' as never);

    await expect(features.create({ title: 'X', priority: 1 } as never)).rejects.toMatchObject({
      code: 'ORM.CAPABILITY_MISSING',
      message:
        "`create()` is unavailable: your contract declares no dependency on `db.returning`. To enable it, add `db.returning` to your contract's required capabilities.",
      meta: { capability: 'returning', action: 'create()' },
    });
    expect(() => features.createAll([{ title: 'X', priority: 1 } as never])).toThrow(
      expect.objectContaining({
        code: 'ORM.CAPABILITY_MISSING',
        message:
          "`createAll()` is unavailable: your contract declares no dependency on `db.returning`. To enable it, add `db.returning` to your contract's required capabilities.",
        meta: { capability: 'returning', action: 'createAll()' },
      }),
    );
  });

  it('createAll() with the skip option throws for MTI variants', async () => {
    const { collection } = createReturningMixedPolyCollection();
    const narrowed = collection.variant('feature' as never) as typeof collection;
    expect(() =>
      narrowed.createAll([{ title: 'X', priority: 1 } as never], { onConflict: 'skip' }),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'The onConflict option is not supported on variant "Feature" of model "Task" because the variant is stored in its own table. Leave the option out; a duplicate row then makes the call fail.',
      }),
    );
  });

  it('createAndCount() with the skip option keeps the createAndCount() message for MTI variants', async () => {
    const { collection } = createReturningMixedPolyCollection();
    const narrowed = collection.variant('feature' as never) as typeof collection;
    await expect(
      narrowed.createAndCount([{ title: 'X', priority: 1 } as never], { onConflict: 'skip' }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'createAndCount() is not supported for MTI variant "Feature" on model "Task". Use createAll() instead.',
      }),
    );
  });
});

describe('variant upsert', () => {
  it('checks a filter added before the variant, so it needs a transaction', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    const narrowed = collection
      .where({ title: 'Crash' } as never)
      .variant('bug' as never) as typeof collection;

    await expect(
      narrowed.upsert({
        create: { title: 'Crash', severity: 'critical' } as never,
        update: { title: 'Updated' } as never,
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: { method: 'upsert()', model: 'Bug', reason: 'no-transaction' },
      }),
    );
    expect(runtime.executions).toEqual([]);
  });

  it("on a variant with its own table, gives the filter's refusal when a filtered upsert cannot open a transaction", async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    const features = collection.variant('feature' as never) as typeof collection;

    await expect(
      features.where({ title: 'Dark mode' } as never).upsert({
        create: { title: 'Dark mode', priority: 1 } as never,
        update: { priority: 2 } as never,
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message: expect.stringContaining('through a filtered collection needs a transaction'),
        meta: { method: 'upsert()', model: 'Feature', reason: 'no-transaction' },
      }),
    );
    expect(runtime.executions).toEqual([]);
  });

  it('checks a filter besides the variant itself, so it needs a transaction', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    const narrowed = collection.variant('bug' as never) as typeof collection;

    await expect(
      narrowed.where({ title: 'Crash' } as never).upsert({
        create: { title: 'Crash', severity: 'critical' } as never,
        update: { title: 'Updated' } as never,
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        meta: { method: 'upsert()', model: 'Bug', reason: 'no-transaction' },
      }),
    );
    expect(runtime.executions).toEqual([]);
  });

  function createTransactionalMixedPolyCollection(withoutKeys: readonly string[] = []) {
    const contract = withoutCapabilityKeys(
      withReturningCapability(buildMixedPolyContract()),
      withoutKeys,
    );
    const context = { ...getTestContext(), contract };
    const runtime = createMockRuntime();
    const settled: string[] = [];
    const withTransaction = {
      ...runtime,
      async transaction<R>(fn: (tx: typeof runtime) => PromiseLike<R>): Promise<R> {
        try {
          const result = await fn(runtime);
          settled.push('committed');
          return result;
        } catch (error) {
          settled.push('rolled back');
          throw error;
        }
      },
    };
    const txRuntime = { ...withTransaction, [activitySource]: stubActivitySource(withTransaction) };
    const collection = new Collection({ runtime: txRuntime, context }, 'Task', {
      namespaceId: 'public',
    });
    return {
      bugs: collection.variant('bug' as never) as typeof collection,
      features: collection.variant('feature' as never) as typeof collection,
      runtime,
      settled,
    };
  }

  it('refuses without a transaction, which rolls the upsert back when a row of another variant holds its key', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    const narrowed = collection.variant('bug' as never) as typeof collection;

    await expect(
      narrowed.upsert({
        create: { title: 'Crash', severity: 'critical' } as never,
        update: { title: 'Updated' } as never,
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message:
          'upsert() on variant "Bug" of model "Task" needs a transaction, to roll the upsert back when its conflict values are on a row of another variant, and the queryable it runs on cannot open one',
        meta: { method: 'upsert()', model: 'Task', variant: 'bug', reason: 'no-transaction' },
      }),
    );
    expect(runtime.executions).toEqual([]);
  });

  it('injects discriminator into upsert create values for STI variant', async () => {
    const { bugs, runtime } = createTransactionalMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 1, title: 'Crash', type: 'bug', severity: 'critical' }],
      [{ id: 1 }],
    ]);

    await bugs.upsert({
      create: { title: 'Crash', severity: 'critical' } as never,
      update: { title: 'Updated' } as never,
    });

    const execution = runtime.executions[0]!;
    const ast = execution.plan.ast as InsertAst;
    expect(ast.kind).toBe('insert');

    const insertRow = ast.rows![0]!;
    const typeParam = insertRow['type'];
    expect(typeParam).toBeDefined();
    expect((typeParam as { value: unknown }).value).toBe('bug');

    expect(insertRow['severity']).toBeDefined();
  });

  it('checks in the transaction that the upserted row is a row of the variant', async () => {
    const { bugs, runtime, settled } = createTransactionalMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 1, title: 'Crash', type: 'bug', severity: 'critical' }],
      [{ id: 1 }],
    ]);

    const row = await bugs.upsert({
      create: { title: 'Crash', severity: 'critical' } as never,
      update: {} as never,
    });

    const check = runtime.executions[1]?.plan.ast as SelectAst;
    expect({
      statements: runtime.executions.map(({ plan }) => plan.ast.kind),
      conditions: collectColumnRefs(check.where).map((ref) => `${ref.table}.${ref.column}`),
      row,
      settled,
    }).toEqual({
      statements: ['insert', 'select'],
      conditions: ['tasks.type', 'tasks.id'],
      row: { id: 1, title: 'Crash', type: 'bug', severity: 'critical' },
      settled: ['committed'],
    });
  });

  it('rejects and rolls back when the row that holds the conflict values is of another variant', async () => {
    const { bugs, runtime, settled } = createTransactionalMixedPolyCollection();
    runtime.setNextResults([[{ id: 1, title: 'Updated', type: 'chore', severity: null }], []]);

    await expect(
      bugs.upsert({
        create: { id: 1, title: 'Crash', severity: 'critical' } as never,
        update: { title: 'Updated' } as never,
      }),
    ).rejects.toMatchObject({
      code: 'ORM.VARIANT_KEY_CONFLICT',
      message:
        'upsert() on variant "Bug" of model "Task" found its conflict values (id) on a row of another variant, so it wrote nothing',
      meta: { method: 'upsert()', model: 'Task', variant: 'bug' },
    });
    expect(settled).toEqual(['rolled back']);
  });

  it.each([
    { filter: 'without where()', where: {}, read: [], reads: [] },
    {
      filter: 'with where(), when the row appears after the read before the upsert',
      where: { title: 'Dark mode' },
      read: [[]],
      reads: ['select'],
    },
  ])(
    "on a variant with its own table, refuses another variant's row before it writes the variant table, $filter",
    async ({ where, read, reads }) => {
      const { features, runtime, settled } = createTransactionalMixedPolyCollection();
      runtime.setNextResults([...read, [{ id: 1, title: 'Dark mode', type: 'bug' }], []]);

      await expect(
        features.where(where as never).upsert({
          create: { id: 1, title: 'Dark mode', priority: 1 } as never,
          update: { priority: 2 } as never,
        }),
      ).rejects.toMatchObject({
        code: 'ORM.VARIANT_KEY_CONFLICT',
        meta: { method: 'upsert()', model: 'Task', variant: 'feature' },
      });
      expect({
        statements: runtime.executions.map(({ plan }) => plan.ast.kind),
        settled,
      }).toEqual({ statements: [...reads, 'insert', 'select'], settled: ['rolled back'] });
    },
  );

  it('is refused on a contract that does not require conn.interactiveTransactions, before any statement', async () => {
    const { bugs, runtime } = createTransactionalMixedPolyCollection(['interactiveTransactions']);

    await expect(
      bugs.upsert({
        create: { id: 1, title: 'Crash', severity: 'critical' } as never,
        update: { title: 'Updated' } as never,
      }),
    ).rejects.toMatchObject({
      code: 'ORM.CAPABILITY_MISSING',
      message:
        '`upsert()` on variant "Bug" of model "Task" is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. It upserts the row, then reads it back as a row of the variant in the same transaction, and rolls the upsert back when a row of another variant holds its conflict values. To enable it, add `conn.interactiveTransactions` to your contract\'s required capabilities.',
      meta: {
        method: 'upsert()',
        model: 'Task',
        variant: 'bug',
        capability: 'conn.interactiveTransactions',
      },
    });
    expect(runtime.executions).toEqual([]);
  });

  describe('with where()', () => {
    it('rejects with the variant conflict when the row that holds the conflict values is of another variant', async () => {
      const { bugs, runtime, settled } = createTransactionalMixedPolyCollection();
      runtime.setNextResults([[{ id: 1 }], [], []]);

      await expect(
        bugs.where({ title: 'Crash' } as never).upsert({
          create: { id: 1, title: 'Crash', severity: 'critical' } as never,
          update: { title: 'Updated' } as never,
        }),
      ).rejects.toMatchObject({
        code: 'ORM.VARIANT_KEY_CONFLICT',
        meta: { method: 'upsert()', model: 'Task', variant: 'bug' },
      });
      expect({
        statements: runtime.executions.map(({ plan }) => plan.ast.kind),
        settled,
      }).toEqual({ statements: ['select', 'select', 'select'], settled: ['rolled back'] });
    });

    it('rejects with the variant conflict when a row of another variant appears between the read before the upsert and the upsert', async () => {
      const { bugs, runtime, settled } = createTransactionalMixedPolyCollection();
      runtime.setNextResults([[], [{ id: 1, title: 'Updated', type: 'chore' }], [], []]);

      await expect(
        bugs.where({ title: 'Crash' } as never).upsert({
          create: { id: 1, title: 'Crash', severity: 'critical' } as never,
          update: { title: 'Updated' } as never,
        }),
      ).rejects.toMatchObject({
        code: 'ORM.VARIANT_KEY_CONFLICT',
        meta: { method: 'upsert()', model: 'Task', variant: 'bug' },
      });
      expect({
        statements: runtime.executions.map(({ plan }) => plan.ast.kind),
        settled,
      }).toEqual({
        statements: ['select', 'insert', 'select', 'select'],
        settled: ['rolled back'],
      });
    });

    it('rejects as outside the filter when the upserted row is of the variant and outside the filter', async () => {
      const { bugs, runtime } = createTransactionalMixedPolyCollection();
      runtime.setNextResults([[], [{ id: 1, title: 'Other', type: 'bug' }], [], [{ id: 1 }]]);

      await expect(
        bugs.where({ title: 'Crash' } as never).upsert({
          create: { id: 1, title: 'Crash', severity: 'critical' } as never,
          update: { title: 'Other' } as never,
        }),
      ).rejects.toMatchObject({
        code: 'ORM.ARGUMENT_INVALID',
        meta: { method: 'upsert()', model: 'Bug', problem: 'row-outside-filter' },
      });
      expect(runtime.executions.map(({ plan }) => plan.ast.kind)).toEqual([
        'select',
        'insert',
        'select',
        'select',
      ]);
    });

    it('rejects as outside the filter when the row is of the variant and outside the filter', async () => {
      const { bugs, runtime } = createTransactionalMixedPolyCollection();
      runtime.setNextResults([[{ id: 1 }], [], [{ id: 1 }]]);

      await expect(
        bugs.where({ title: 'Crash' } as never).upsert({
          create: { id: 1, title: 'Crash', severity: 'critical' } as never,
          update: { title: 'Updated' } as never,
        }),
      ).rejects.toMatchObject({
        code: 'ORM.ARGUMENT_INVALID',
        meta: { method: 'upsert()', model: 'Bug', problem: 'existing-row-outside-filter' },
      });
    });
  });
});

describe('MTI variant create (two-INSERT orchestration)', () => {
  it.each([1, 2])('shares a defaults cache across both tables and all %i rows', async (count) => {
    const contract = withReturningCapability(buildMixedPolyContract());
    const baseContext = getTestContext();
    const applyMutationDefaults = vi.fn(baseContext.applyMutationDefaults);
    const context = { ...baseContext, contract, applyMutationDefaults };
    const runtime = createMockRuntime();
    const collection = new Collection({ runtime, context }, 'Task', { namespaceId: 'public' });
    const narrowed = collection.variant('feature' as never) as typeof collection;
    const input = Array.from({ length: count }, (_, index) => ({
      title: `Feature ${index}`,
      priority: index,
    }));
    const results = input.flatMap((row, index) => [
      [{ id: index + 1, title: row.title, type: 'feature' }],
      [{ id: index + 1, priority: row.priority }],
    ]);
    runtime.setNextResults(results);

    await narrowed.createAll(input as never).toArray();

    const calls = applyMutationDefaults.mock.calls.map(([options]) => options);
    expect(calls.map(({ entry }) => entry)).toEqual(input.flatMap(() => ['tasks', 'features']));
    const cache = calls[0]!.defaultValueCache;
    expect(cache).toBeInstanceOf(Map);
    for (const call of calls) {
      expect(call.defaultValueCache).toBe(cache);
    }

    applyMutationDefaults.mockClear();
    runtime.setNextResults(results);
    await narrowed.createAll(input as never).toArray();
    expect(applyMutationDefaults.mock.calls[0]![0].defaultValueCache).toBeInstanceOf(Map);
    expect(applyMutationDefaults.mock.calls[0]![0].defaultValueCache).not.toBe(cache);
  });

  it('executes two INSERTs: base table then variant table', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 10, title: 'Dark mode', type: 'feature' }],
      [{ id: 10, priority: 1 }],
    ]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    await narrowed.createAll([{ title: 'Dark mode', priority: 1 } as never]).toArray();

    expect(runtime.executions).toHaveLength(2);

    const baseAst = runtime.executions[0]!.plan.ast as InsertAst;
    expect(baseAst.kind).toBe('insert');
    expect(baseAst.table.name).toBe('tasks');

    const baseRow = baseAst.rows![0]!;
    expect(baseRow['title']).toBeDefined();
    expect(baseRow['type']).toBeDefined();
    expect((baseRow['type'] as { value: unknown }).value).toBe('feature');
    expect(baseRow['priority']).toBeUndefined();

    const variantAst = runtime.executions[1]!.plan.ast as InsertAst;
    expect(variantAst.kind).toBe('insert');
    expect(variantAst.table.name).toBe('features');

    const variantRow = variantAst.rows![0]!;
    expect(variantRow['priority']).toBeDefined();
    expect(variantRow['id']).toBeDefined();
    expect((variantRow['id'] as { value: unknown }).value).toBe(10);
  });

  it('uses variant RETURNING result for the yielded row', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([
      [{ id: 10, title: 'Dark mode', type: 'feature' }],
      [{ features__priority: 99 }],
    ]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    const rows = await narrowed.createAll([{ title: 'Dark mode', priority: 1 } as never]).toArray();

    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveProperty('priority', 99);
  });

  function projectedColumns(ast: unknown): string[] {
    return (ast as SelectAst).projection.map((item) =>
      item.expr instanceof ColumnRef ? `${item.expr.table}.${item.expr.column}` : item.expr.kind,
    );
  }

  it('reads the selected fields back from both tables after the two INSERTs', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([[{ id: 10 }], [{ id: 10, features__priority: 1 }]]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    const row = await narrowed
      .select('id', 'priority' as never)
      .create({ title: 'Dark mode', priority: 1 } as never);

    expect({
      statements: runtime.executions.map(({ plan }) => plan.ast.kind),
      projected: projectedColumns(runtime.executions[2]?.plan.ast),
      row,
    }).toEqual({
      statements: ['insert', 'insert', 'select'],
      projected: ['tasks.id', 'features.priority'],
      row: { id: 10, priority: 1 },
    });
  });

  it('updateFirst() returning a selected field of the variant reads it from the variant table', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([[{ id: 10 }], [{ id: 10 }], [{ id: 10, features__priority: 1 }]]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    const row = await narrowed
      .where({ id: 10 } as never)
      .select('id', 'priority' as never)
      .updateFirst({ title: 'Darker mode' } as never);

    expect({
      statements: runtime.executions.map(({ plan }) => plan.ast.kind),
      projected: projectedColumns(runtime.executions.at(-1)?.plan.ast),
      row,
    }).toEqual({
      statements: ['select', 'update', 'select'],
      projected: ['tasks.id', 'features.priority'],
      row: { id: 10, priority: 1 },
    });
  });

  it('create() reads back a selection of only variant fields', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([[{ id: 10 }], [{ features__priority: 1 }]]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    const row = await narrowed
      .select('priority' as never)
      .create({ title: 'Dark mode', priority: 1 } as never);

    expect({
      statements: runtime.executions.map(({ plan }) => plan.ast.kind),
      projected: projectedColumns(runtime.executions[2]?.plan.ast),
      row,
    }).toEqual({
      statements: ['insert', 'insert', 'select'],
      projected: ['features.priority'],
      row: { priority: 1 },
    });
  });

  it('create() reads back a selection without the key', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([[{ id: 10 }], [{ title: 'Dark mode' }]]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    const row = await narrowed
      .select('title' as never)
      .create({ title: 'Dark mode', priority: 1 } as never);

    expect({
      statements: runtime.executions.map(({ plan }) => plan.ast.kind),
      projected: projectedColumns(runtime.executions[2]?.plan.ast),
      row,
    }).toEqual({
      statements: ['insert', 'insert', 'select'],
      projected: ['tasks.title'],
      row: { title: 'Dark mode' },
    });
  });

  it('updateFirst() returning a selection of only variant fields reads it from the variant table', async () => {
    const { collection, runtime } = createReturningMixedPolyCollection();
    runtime.setNextResults([[{ id: 10 }], [{ id: 10 }], [{ features__priority: 1 }]]);

    const narrowed = collection.variant('feature' as never) as typeof collection;
    const row = await narrowed
      .where({ id: 10 } as never)
      .select('priority' as never)
      .updateFirst({ title: 'Darker mode' } as never);

    expect({
      statements: runtime.executions.map(({ plan }) => plan.ast.kind),
      projected: projectedColumns(runtime.executions.at(-1)?.plan.ast),
      row,
    }).toEqual({
      statements: ['select', 'update', 'select'],
      projected: ['features.priority'],
      row: { priority: 1 },
    });
  });

  it('wraps both INSERTs in a transaction when available', async () => {
    const contract = withReturningCapability(buildMixedPolyContract());
    const baseContext = getTestContext();
    const context = { ...baseContext, contract };
    const baseRuntime = createMockRuntime();
    baseRuntime.setNextResults([
      [{ id: 10, title: 'Dark mode', type: 'feature' }],
      [{ id: 10, priority: 1 }],
    ]);

    const settled: string[] = [];
    const withTransaction = {
      ...baseRuntime,
      async transaction<R>(fn: (tx: typeof baseRuntime) => PromiseLike<R>): Promise<R> {
        const result = await fn(baseRuntime);
        settled.push('committed');
        return result;
      },
    };
    const txRuntime = { ...withTransaction, [activitySource]: stubActivitySource(withTransaction) };

    const collection = new Collection({ runtime: txRuntime, context }, 'Task', {
      namespaceId: 'public',
    });
    const narrowed = collection.variant('feature' as never) as typeof collection;
    await narrowed.createAll([{ title: 'Dark mode', priority: 1 } as never]).toArray();

    expect(settled).toEqual(['committed']);
    expect(baseRuntime.executions).toHaveLength(2);
  });
});
