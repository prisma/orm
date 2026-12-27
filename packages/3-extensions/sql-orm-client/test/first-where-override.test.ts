import type { AnyExpression } from '@internal/sql-relational-core/ast';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { orm } from '../src/orm';
import { createMockRuntime, getTestContext, isSelectAst, type TestContract } from './helpers';

const baseWhere = blindCast<
  (this: unknown, filter: unknown) => unknown,
  'where takes every filter form at run time'
>(Collection.prototype.where);

class PublishedPosts extends Collection<TestContract, 'Post'> {
  override where(filter: unknown) {
    return blindCast<never, 'the override returns the same collection, filtered further'>(
      baseWhere.call(
        baseWhere.call(this, filter),
        (post: { views: { gte(value: number): unknown } }) => post.views.gte(100),
      ),
    );
  }
}

function setup() {
  const runtime = createMockRuntime();
  const db = orm({ runtime, context: getTestContext(), collections: { Post: PublishedPosts } });
  const Post = blindCast<
    {
      first(filter: unknown): Promise<unknown>;
      firstOrThrow(filter: unknown): Promise<unknown>;
      readonly prepared: { first(filter: unknown): { readonly plan: { readonly ast: unknown } } };
    },
    'the calls pass both filter forms'
  >(db.public.Post);
  return { Post, runtime };
}

function filteredColumns(ast: unknown): string[] {
  if (!isSelectAst(ast) || ast.where === undefined) return [];
  return blindCast<AnyExpression, 'a where is an expression'>(ast.where)
    .collectColumnRefs()
    .map((column) => column.column)
    .sort();
}

describe('first and firstOrThrow on a collection class that overrides where', () => {
  it.each([
    ['an object', { id: 1 }],
    ['a callback', (post: { id: { eq(value: number): unknown } }) => post.id.eq(1)],
  ])('first with %s applies the override', async (_form, filter) => {
    const { Post, runtime } = setup();
    runtime.setNextResults([[]]);
    await Post.first(filter);
    expect(filteredColumns(runtime.executions[0]?.plan.ast)).toEqual(['id', 'views']);
  });

  it('firstOrThrow applies the override', async () => {
    const { Post, runtime } = setup();
    runtime.setNextResults([[{ id: 1 }]]);
    await Post.firstOrThrow({ id: 1 }).catch(() => undefined);
    expect(filteredColumns(runtime.executions[0]?.plan.ast)).toEqual(['id', 'views']);
  });

  it('prepared.first applies the override', () => {
    const { Post } = setup();
    expect(filteredColumns(Post.prepared.first({ id: 1 }).plan.ast)).toEqual(['id', 'views']);
  });

  it('a filter error still names first', async () => {
    const { Post } = setup();
    await expect(Post.first(() => undefined)).rejects.toMatchObject({
      meta: { method: 'first', problem: 'not-a-condition' },
    });
  });

  it('a filter error still names first when the override wraps the callback', async () => {
    class WrappingPosts extends Collection<TestContract, 'Post'> {
      override where(filter: unknown) {
        const wrapped =
          typeof filter === 'function'
            ? (...args: unknown[]) => Reflect.apply(filter, undefined, args)
            : filter;
        return blindCast<never, 'the override returns the same collection'>(
          baseWhere.call(this, wrapped),
        );
      }
    }
    const runtime = createMockRuntime();
    const db = orm({ runtime, context: getTestContext(), collections: { Post: WrappingPosts } });
    const Post = blindCast<{ first(filter: unknown): Promise<unknown> }, 'a JavaScript caller'>(
      db.public.Post,
    );
    await expect(Post.first(() => undefined)).rejects.toMatchObject({
      meta: { method: 'first', problem: 'not-a-condition' },
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Return a condition from the function. Check the value before the query: without it, first could return any row. To read the first row, call first() without an argument.',
        },
      ],
    });
    expect(runtime.executions).toHaveLength(0);
  });
});
