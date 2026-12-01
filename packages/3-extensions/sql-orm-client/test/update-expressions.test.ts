import { ColumnRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { createChainingOrm } from './collection-chaining-fixture';

describe('native update expressions', () => {
  it.each([undefined, null, [], Promise.resolve({ views: 1 })])(
    'rejects an untyped callback result %s before graph execution',
    async (value) => {
      const { db, runtime } = createChainingOrm();
      const target = db.Post.whereUnique({ id: 7 });
      await expect(Reflect.apply(target.update, target, [() => value])).rejects.toMatchObject({
        code: 'ORM.ARGUMENT_INVALID',
      });
      expect(runtime.executions).toEqual([]);
    },
  );
  it('updates one selected row atomically, preserving both unique and additional guards', async () => {
    const { db, runtime } = createChainingOrm();
    runtime.setNextResults([[{ id: 7, views: 12 }]]);
    let calls = 0;
    const result = await db.Post.whereUnique({ id: 7 })
      .where({ userId: 3 })
      .select('id', 'views')
      .updateOrThrow((post, { fns }) => {
        calls++;
        return {
          views: fns.raw`${post.views} + ${2}`.returns('pg/int4@1'),
          title: 'Changed',
          userId: undefined,
        };
      });
    expect(result).toEqual({ id: 7, views: 12 });
    expect(calls).toBe(1);
    expect(runtime.executions).toHaveLength(1);
    const ast = runtime.executions[0]?.plan.ast;
    expect(ast?.kind).toBe('update');
    if (ast?.kind !== 'update') throw new Error('Expected one UPDATE');
    expect(Object.keys(ast.set).sort()).toEqual(['title', 'views']);
    expect(ast.set['views']?.kind).toBe('raw-expr');
    expect(ast.set['title']).toMatchObject({ value: 'Changed' });
    expect(JSON.stringify(ast.where)).toContain('user_id');
    expect(JSON.stringify(ast.where)).toContain('3');
    expect(JSON.stringify(ast.where)).toContain('7');
  });

  it('retains the required-row failure when no row matches', async () => {
    const { db, runtime } = createChainingOrm();
    await expect(
      db.Post.whereUnique({ id: 7 })
        .select('id')
        .updateOrThrow((post, { fns }) => ({
          views: fns.raw`${post.views} + 1`.returns('pg/int4@1'),
        })),
    ).rejects.toMatchObject({ code: 'RUNTIME.NO_ROWS' });
    expect(runtime.executions).toHaveLength(1);
    expect(runtime.executions[0]?.plan.ast?.kind).toBe('update');
  });

  it('supports nullable single-row and streamed bulk updates', async () => {
    const { db, runtime } = createChainingOrm();
    expect(
      await db.Post.whereUnique({ id: 7 })
        .select('id')
        .update((post) => ({
          views: post.views,
        })),
    ).toBeNull();
    runtime.setNextResults([
      [
        { id: 1, views: 4 },
        { id: 2, views: 9 },
      ],
    ]);
    expect(
      await db.Post.where({ userId: 3 })
        .select('id', 'views')
        .updateAll((post, { fns }) => ({
          views: fns.raw`${post.views} * 2`.returns('pg/int4@1'),
        })),
    ).toEqual([
      { id: 1, views: 4 },
      { id: 2, views: 9 },
    ]);
    expect(runtime.executions.map(({ plan }) => plan.ast?.kind)).toEqual(['update', 'update']);
  });

  it('uses affected-row count without a row query', async () => {
    const { db, runtime } = createChainingOrm();
    runtime.setNextStats([{ affectedRows: 3 }]);
    expect(
      await db.Post.where({ userId: 3 }).updateAndCount((post, { fns }) => ({
        views: fns.raw`${post.views} - 1`.returns('pg/int4@1'),
      })),
    ).toBe(3);
    expect(
      runtime.executions.map(({ operation, plan }) => ({ operation, kind: plan.ast?.kind })),
    ).toEqual([{ operation: 'execute', kind: 'update' }]);
  });

  it('refuses expressions from a table outside the update before executing anything', async () => {
    const { db, runtime } = createChainingOrm();
    const outside = {
      returnType: { codecId: 'pg/int4@1', nullable: false } as const,
      buildAst: () => ColumnRef.of('outside', 'views'),
    };
    await expect(
      db.Post.whereUnique({ id: 7 }).update(() => ({ views: outside })),
    ).rejects.toMatchObject({ code: 'ORM.ARGUMENT_INVALID' });
    expect(runtime.executions).toEqual([]);
  });

  it('rejects a codec mismatch at the JavaScript boundary', async () => {
    const { db, runtime } = createChainingOrm();
    const target = db.Post.whereUnique({ id: 7 });
    const bad = {
      returnType: { codecId: 'pg/text@1', nullable: false },
      buildAst: () => ColumnRef.of('posts', 'title'),
    };
    await expect(
      Reflect.apply(target.update, target, [() => ({ views: bad })]),
    ).rejects.toMatchObject({ code: 'ORM.ARGUMENT_INVALID' });
    expect(runtime.executions).toEqual([]);
  });

  it('rejects a nullable expression assigned to a required scalar', async () => {
    const { db, runtime } = createChainingOrm();
    const target = db.Post.whereUnique({ id: 7 });
    const bad = {
      returnType: { codecId: 'pg/int4@1', nullable: true },
      buildAst: () => ColumnRef.of('posts', 'views'),
    };
    await expect(
      Reflect.apply(target.update, target, [() => ({ views: bad })]),
    ).rejects.toMatchObject({ code: 'ORM.ARGUMENT_INVALID' });
    expect(runtime.executions).toEqual([]);
  });

  it('uses the same expression assignments in an upsert conflict branch', async () => {
    const { db, runtime } = createChainingOrm();
    runtime.setNextResults([[{ id: 7, views: 4 }]]);
    expect(
      await db.Post.select('id', 'views').upsert({
        create: { id: 7, title: 'New', userId: 3, views: 1, embedding: null },
        update: (post, { fns }) => ({ views: fns.raw`${post.views} + 1`.returns('pg/int4@1') }),
      }),
    ).toEqual({ id: 7, views: 4 });
    expect(runtime.executions).toHaveLength(1);
    expect(runtime.executions[0]?.plan.ast?.kind).toBe('insert');
    expect(JSON.stringify(runtime.executions[0]?.plan.ast)).toContain('raw');
  });

  it('keeps SQL null as a codec input', async () => {
    const { db, runtime } = createChainingOrm();
    runtime.setNextResults([[{ id: 7, embedding: null }]]);
    expect(
      await db.Post.whereUnique({ id: 7 })
        .select('id', 'embedding')
        .updateOrThrow(() => ({ embedding: null })),
    ).toEqual({ id: 7, embedding: null });
    const ast = runtime.executions[0]?.plan.ast;
    if (ast?.kind !== 'update') throw new Error('Expected one UPDATE');
    expect(ast.set['embedding']).toMatchObject({ value: null });
  });
});
