import { type AnyExpression, NullCheckExpr } from '@internal/sql-relational-core/ast';
import { websearchToTsquery } from '@internal/target-postgres/full-text';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { and, not, or } from '../src/filters';
import { createChainingOrm } from './collection-chaining-fixture';
import { isSelectAst } from './helpers';

type Filter = Record<string, unknown>;
type FieldConditions = Record<string, (...operands: unknown[]) => unknown>;
type Row = Record<string, FieldConditions>;
type Tools = { readonly fns: FieldConditions };
type Condition = (row: Row, tools: Tools) => unknown;

interface LooseCollection {
  where(filter: unknown): LooseCollection;
  whereUnique(filter: unknown): LooseCollection;
  first(...args: unknown[]): Promise<unknown>;
  firstOrThrow(...args: unknown[]): Promise<unknown>;
  orderBy(order: (row: Row) => unknown): LooseCollection;
  cursor(values: Filter): LooseCollection;
  include(name: string, refine: (rows: LooseCollection) => unknown): LooseCollection;
  groupBy(field: string): { having(predicate: (having: FieldConditions) => unknown): unknown };
  readonly prepared: {
    first(filter: unknown): unknown;
    firstOrThrow(filter: unknown): unknown;
  };
  updateFirst(data: Record<string, unknown>): Promise<unknown>;
  deleteAll(): unknown;
  all(): Promise<unknown>;
}

/** The client as a JavaScript caller sees it: no argument is checked. */
function untyped() {
  const { plain, runtime } = createChainingOrm();
  const { Post, User } = blindCast<
    { Post: LooseCollection; User: LooseCollection },
    'the calls in this file are the ones the types refuse'
  >(plain);
  return { Post, User, runtime };
}

type Client = ReturnType<typeof untyped>;

async function refusal(call: (client: Client) => unknown) {
  const client = untyped();
  let error: unknown;
  try {
    await call(client);
  } catch (caught) {
    error = caught;
  }
  expect(client.runtime.executions).toHaveLength(0);
  expect(error).toBeInstanceOf(Error);
  return error;
}

const undefinedComparison = (meta: Record<string, unknown>) =>
  expect.objectContaining({
    code: 'ORM.ARGUMENT_INVALID',
    meta: expect.objectContaining({ ...meta, problem: 'undefined-comparison-value' }),
  });

describe('a comparison with an undefined operand', () => {
  it.each(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'in', 'notIn', 'ilike'])(
    '%s on a field is refused',
    async (operator) => {
      expect(
        await refusal(({ Post }) =>
          Post.where((post: Row) => post['title']?.[operator]?.(undefined)),
        ),
      ).toEqual(undefinedComparison({ model: 'Post', field: 'title', operator }));
    },
  );

  it.each(['in', 'notIn'])('%s refuses a list with an undefined item', async (operator) => {
    expect(
      await refusal(({ Post }) =>
        Post.where((post: Row) => post['id']?.[operator]?.([1, undefined])),
      ),
    ).toEqual(undefinedComparison({ model: 'Post', field: 'id', operator, item: 1 }));
  });

  it('names the undefined item of a list, and says to remove it', async () => {
    expect(
      await refusal(({ Post }) => Post.where((post: Row) => post['id']?.['in']?.([1, undefined]))),
    ).toMatchObject({
      message: 'Cannot compare Post.id with in: item 1 of the list is undefined',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Remove undefined items before the call, as in values.filter((v) => v !== undefined).',
        },
      ],
    });
  });

  it.each(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'ilike'])(
    'fns.%s is refused',
    async (operator) => {
      expect(
        await refusal(({ Post }) =>
          Post.where((post: Row, { fns }: Tools) => fns[operator]?.(post['title'], undefined)),
        ),
      ).toEqual(undefinedComparison({ model: 'Post', operator }));
    },
  );

  it('fns.eq refuses an undefined first operand, and fns.in an undefined item', async () => {
    expect(
      await refusal(({ Post }) =>
        Post.where((post: Row, { fns }: Tools) => fns['eq']?.(undefined, post['title'])),
      ),
    ).toEqual(undefinedComparison({ model: 'Post', operator: 'eq' }));
    expect(
      await refusal(({ Post }) =>
        Post.where((post: Row, { fns }: Tools) => fns['in']?.(post['id'], [1, undefined])),
      ),
    ).toEqual(undefinedComparison({ model: 'Post', operator: 'in', item: 1 }));
  });

  it('fns names the model and the fns call in its advice', async () => {
    expect(
      await refusal(({ Post }) =>
        Post.where((post: Row, { fns }: Tools) => fns['eq']?.(post['title'], undefined)),
      ),
    ).toMatchObject({
      message: 'Cannot filter Post with fns.eq: an operand is undefined',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If the value is required, check it before the query. If the filter is optional, write .with((q) => value !== undefined && q.where((row, { fns }) => fns.eq(row.field, value))), which matches more rows when there is no value. To compare with no value, pass null to fns.eq or fns.ne.',
        },
      ],
    });
  });

  it('an operation that is not a comparison does not suggest a where', async () => {
    expect(
      await refusal(({ Post }) =>
        Post.orderBy((post: Row) =>
          blindCast<{ asc(): unknown }, 'a field operation returns an orderable value'>(
            post['title']?.['fullTextRank']?.(undefined),
          ).asc(),
        ),
      ),
    ).toMatchObject({
      meta: expect.objectContaining({ operator: 'fullTextRank' }),
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Check the value before the query, or leave the call out when there is no value.',
        },
      ],
    });
  });

  it.each(['first', 'firstOrThrow'])('inside %s does not suggest with', async (method) => {
    const error = await refusal(({ Post }) =>
      blindCast<(filter: unknown) => Promise<unknown>, 'first and firstOrThrow take a callback'>(
        Post[method === 'first' ? 'first' : 'firstOrThrow'],
      ).call(Post, (post: Row) => post['title']?.['eq']?.(undefined)),
    );
    expect(error).toMatchObject({
      meta: expect.objectContaining({ method }),
      nextActions: [
        {
          kind: 'user-choice',
          label: `Check the value before the query: without it, ${method} could return any row. To compare with no value, pass null to eq or neq.`,
        },
      ],
    });
  });

  it('inside a relation filter inside first, the advice does not suggest with', async () => {
    expect(
      await refusal(({ User }) =>
        User.first((user: Row) =>
          user['posts']?.['some']?.((post: Row) => post['title']?.['eq']?.(undefined)),
        ),
      ),
    ).toMatchObject({
      meta: expect.objectContaining({ model: 'Post', field: 'title', method: 'some' }),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Check the value before the query: without it, first could return any row. To compare with no value, pass null to eq or neq.',
        },
      ],
    });
  });

  it.each([
    ['sum', 'views', 'Cannot compare sum(views) of Post with gt: the value is undefined'],
    ['count', undefined, 'Cannot compare count() of Post with gt: the value is undefined'],
  ])('having on %s refuses it and names the aggregate', async (aggregate, field, message) => {
    expect(
      await refusal(({ Post }) =>
        Post.groupBy('userId').having((having) =>
          blindCast<FieldConditions, 'a metric has comparisons'>(
            having[aggregate]?.(...(field === undefined ? [] : [field])),
          )['gt']?.(undefined),
        ),
      ),
    ).toMatchObject({
      message,
      meta: expect.objectContaining({ model: 'Post', method: 'having', operator: 'gt' }),
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Check the value before the query, and call having only when there is one.',
        },
      ],
    });
  });

  it('names the field, the operator and the advice', async () => {
    expect(
      await refusal(({ Post }) => Post.where((post: Row) => post['title']?.['eq']?.(undefined))),
    ).toMatchObject({
      message: 'Cannot compare Post.title with eq: the value is undefined',
      why: 'A comparison with undefined would match no row, or rows the filter does not name.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If the value is required, check it before the query. If the filter is optional, write .with((q) => value !== undefined && q.where((row) => row.title.eq(value))), which matches more rows when there is no value. To compare with no value, pass null to eq or neq.',
        },
      ],
    });
  });

  it.each(['some', 'every', 'none'])(
    'inside %s, the advice puts the whole relation condition inside with',
    async (method) => {
      expect(
        await refusal(({ User }) =>
          User.where((user: Row) =>
            user['posts']?.[method]?.((post: Row) => post['title']?.['eq']?.(undefined)),
          ),
        ),
      ).toMatchObject({
        meta: expect.objectContaining({ model: 'Post', field: 'title', method }),
        nextActions: [
          {
            kind: 'user-choice',
            label: `If the value is required, check it before the query. If the filter is optional, put the whole relation condition inside with: .with((q) => value !== undefined && q.where((row) => row.posts.${method}((r) => r.title.eq(value)))). To compare with no value, pass null to eq or neq.`,
          },
        ],
      });
    },
  );

  it('inside a relation filter inside another, the advice keeps the whole path', async () => {
    expect(
      await refusal(({ User }) =>
        User.where((user: Row) =>
          user['posts']?.['some']?.((post: Row) =>
            post['comments']?.['every']?.((comment: Row) => comment['body']?.['eq']?.(undefined)),
          ),
        ),
      ),
    ).toMatchObject({
      meta: expect.objectContaining({ field: 'body', method: 'every' }),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If the value is required, check it before the query. If the filter is optional, put the whole relation condition inside with: .with((q) => value !== undefined && q.where((row) => row.posts.some((r1) => r1.comments.every((r) => r.body.eq(value))))). To compare with no value, pass null to eq or neq.',
        },
      ],
    });
  });

  it('inside count, the advice puts the whole order inside with', async () => {
    expect(
      await refusal(({ User }) =>
        User.orderBy((user: Row) =>
          blindCast<{ desc(): unknown }, 'count returns an orderable'>(
            user['posts']?.['count']?.((post: Row) => post['title']?.['eq']?.(undefined)),
          ).desc(),
        ),
      ),
    ).toMatchObject({
      meta: expect.objectContaining({ model: 'Post', field: 'title', method: 'count' }),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If the value is required, check it before the query. If the filter is optional, put the whole order inside with: .with((q) => value !== undefined && q.orderBy((row) => row.posts.count((r) => r.title.eq(value)).desc())). To compare with no value, pass null to eq or neq.',
        },
      ],
    });
  });

  it("inside a nested write's where, the advice does not use with", async () => {
    type Mutator = { where(filter: unknown): { deleteAll(): unknown } };
    expect(
      await refusal(({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: Mutator) =>
            posts.where((post: Row) => post['id']?.['eq']?.(undefined)).deleteAll(),
        }),
      ),
    ).toMatchObject({
      meta: expect.objectContaining({ model: 'Post', field: 'id', method: 'where' }),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If the value is required, check it before the query. If the filter is optional, call where only when there is a value, as in value !== undefined ? rows.where((row) => row.id.eq(value)).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none. To compare with no value, pass null to eq or neq.',
        },
      ],
    });
  });

  it("inside a relation filter inside a nested write's where, the advice does not use with", async () => {
    type Mutator = { where(filter: unknown): { deleteAll(): unknown } };
    expect(
      await refusal(({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: Mutator) =>
            posts
              .where((post: Row) =>
                post['comments']?.['some']?.((comment: Row) =>
                  comment['body']?.['eq']?.(undefined),
                ),
              )
              .deleteAll(),
        }),
      ),
    ).toMatchObject({
      meta: expect.objectContaining({ field: 'body', method: 'some' }),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'If the value is required, check it before the query. If the filter is optional, call where only when there is a value, as in value !== undefined ? rows.where((row) => row.comments.some((r) => r.body.eq(value))).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none. To compare with no value, pass null to eq or neq.',
        },
      ],
    });
  });

  it('an operation with an option left out binds no parameter for it, and is accepted', () => {
    const { Post } = untyped();
    let built: unknown;
    expect(() =>
      Post.where((post: Row) => {
        built = post['title']?.['fullTextMatches']?.(websearchToTsquery('alice'));
        return built;
      }),
    ).not.toThrow();
    const values = blindCast<
      { buildAst(): AnyExpression },
      'a predicate operation returns the Boolean field of its result'
    >(built)
      .buildAst()
      .collectParamRefs()
      .flatMap((ref) => (ref.kind === 'param-ref' ? [ref.value] : []));
    expect(values).toEqual(['alice']);
  });

  it('null is still a comparison with null', async () => {
    const { Post, runtime } = untyped();
    await Post.where((post: Row) => post['title']?.['eq']?.(null)).all();
    const ast = runtime.executions[0]?.plan.ast;
    expect(isSelectAst(ast) && ast.where).toBeInstanceOf(NullCheckExpr);
  });
});

describe('a comparison on a Boolean field built from a node', () => {
  it('a comparison on a condition is refused as one on the field it came from', async () => {
    expect(
      await refusal(({ Post }) =>
        Post.where((post: Row) =>
          blindCast<FieldConditions, 'a condition is a Boolean field'>(post['views']?.['gt']?.(10))[
            'eq'
          ]?.(undefined),
        ),
      ),
    ).toEqual(undefinedComparison({ model: 'Post', field: 'views', operator: 'eq' }));
  });

  it('a comparison on an operation result is refused as one on the field it came from', async () => {
    expect(
      await refusal(({ Post }) =>
        Post.where((post: Row) =>
          blindCast<FieldConditions, 'an operation result is a field of its return codec'>(
            post['title']?.['fullTextRank']?.(websearchToTsquery('alice')),
          )['gt']?.(undefined),
        ),
      ),
    ).toEqual(undefinedComparison({ model: 'Post', field: 'title', operator: 'gt' }));
  });

  it('a comparison on a condition from fns is refused as one in fns', async () => {
    expect(
      await refusal(({ Post }) =>
        Post.where((post: Row, { fns }: Tools) =>
          blindCast<FieldConditions, 'a condition from fns is a Boolean field'>(
            fns['eq']?.(post['title'], 'x'),
          )['eq']?.(undefined),
        ),
      ),
    ).toEqual(undefinedComparison({ model: 'Post', operator: 'eq' }));
  });
});

describe('a callback or a part of a condition that is not a condition', () => {
  const notACondition = (method: string) =>
    expect.objectContaining({
      code: 'ORM.ARGUMENT_INVALID',
      meta: expect.objectContaining({ method, problem: 'not-a-condition' }),
    });

  it.each([undefined, null, false, '', 0, {}])('a callback that returns %j', async (returned) => {
    const condition: Condition = () => returned;
    expect(await refusal(({ Post }) => Post.where(condition))).toEqual(notACondition('where'));
    expect(await refusal(({ Post }) => Post.first(condition))).toEqual(notACondition('first'));
    expect(await refusal(({ Post }) => Post.firstOrThrow(condition))).toEqual(
      notACondition('firstOrThrow'),
    );
    for (const method of ['some', 'every', 'none']) {
      expect(
        await refusal(({ User }) =>
          User.where((user: Row) => user['posts']?.[method]?.(condition)),
        ),
      ).toEqual(notACondition(method));
    }
    expect(
      await refusal(({ User }) =>
        User.orderBy((user: Row) =>
          blindCast<{ desc(): unknown }, 'count returns an orderable'>(
            user['posts']?.['count']?.(condition),
          ).desc(),
        ),
      ),
    ).toEqual(notACondition('count'));
    expect(await refusal(({ Post }) => Post.groupBy('userId').having(() => returned))).toEqual(
      notACondition('having'),
    );
  });

  it('first does not point to with', async () => {
    expect(await refusal(({ Post }) => Post.first(() => undefined))).toMatchObject({
      message:
        'Cannot filter Post: the function given to first returned undefined, not a condition',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Return a condition from the function. Check the value before the query: without it, first could return any row. To read the first row, call first() without an argument.',
        },
      ],
    });
  });

  it('a relation filter inside first does not point to with', async () => {
    expect(
      await refusal(({ User }) =>
        User.first((user: Row) => user['posts']?.['some']?.(() => undefined)),
      ),
    ).toMatchObject({
      meta: { model: 'Post', method: 'some', problem: 'not-a-condition' },
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Return a condition from the function. Check the value before the query: without it, first could return any row.',
        },
      ],
    });
  });

  it('a nested write does not point to with', async () => {
    type Mutator = { where(filter: unknown): { deleteAll(): unknown } };
    expect(
      await refusal(({ User }) =>
        User.where({ id: 1 }).updateFirst({
          posts: (posts: Mutator) => posts.where(() => undefined).deleteAll(),
        }),
      ),
    ).toMatchObject({
      meta: { model: 'Post', method: 'where', problem: 'not-a-condition' },
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Return a condition from the function. If the value is required, check it before the query. If the filter is optional, call where only when there is a value, as in value !== undefined ? rows.where((row) => row.field.eq(value)).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none.',
        },
      ],
    });
  });

  it('points to with', async () => {
    expect(await refusal(({ Post }) => Post.where(() => undefined))).toMatchObject({
      message:
        'Cannot filter Post: the function given to where returned undefined, not a condition',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Return a condition from the function. If the value is required, check it before the query. If the filter is optional, write .with((q) => value !== undefined && q.where((row) => row.field.eq(value))), which matches more rows when there is no value.',
        },
      ],
    });
  });

  it.each([undefined, null, false, '', 0, {}])('and, or and not refuse %j', (part) => {
    const condition = blindCast<never, 'a JavaScript caller'>(part);
    expect(() => and(condition)).toThrow(notACondition('and'));
    expect(() => or(condition)).toThrow(notACondition('or'));
    expect(() => not(condition)).toThrow(notACondition('not'));
  });

  it.each(['and', 'or'])(
    'fns.%s refuses undefined, false and null, and accepts true',
    async (method) => {
      for (const part of [undefined, false, null]) {
        expect(
          await refusal(({ Post }) =>
            Post.where((post: Row, { fns }: Tools) =>
              fns[method]?.(post['title']?.['eq']?.('x'), part),
            ),
          ),
        ).toEqual(notACondition(method));
      }
      const { Post } = untyped();
      expect(() =>
        Post.where((post: Row, { fns }: Tools) =>
          fns[method]?.(true, post['title']?.['eq']?.('x')),
        ),
      ).not.toThrow();
    },
  );
});
