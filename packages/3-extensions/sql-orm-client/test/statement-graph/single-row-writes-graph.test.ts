import { describe, expect, it } from 'vitest';
import { all, and } from '../../src/filters';
import { parseMutationInput } from '../../src/relation-mutations';
import { createGraph, updateFirstGraph } from '../../src/statement-graph/collection-graphs';
import { queryGraph } from '../../src/statement-graph/run-graph';
import { createCollectionFor, relatedCollectionOf } from '../collection-fixtures';
import { createMockRuntime, getTestContext } from '../helpers';
import { printGraph } from './print-graph';

interface SingleRowMutator {
  where(filter: object): SingleRowMutator;
  updateFirst(data: object): unknown;
  deleteFirst(): unknown;
  updateAll(data: object): unknown;
  deleteAll(): unknown;
}

interface LinkMutator extends SingleRowMutator {
  create(data: object): unknown;
  connect(criterion: object): unknown;
  disconnect(): unknown;
}

function parsed(modelName: 'User' | 'Post', input: Record<string, unknown>) {
  const context = getTestContext();
  return parseMutationInput(
    context.contract,
    'public',
    modelName,
    input as never,
    relatedCollectionOf(context),
  );
}

function firstRowOf(modelName: 'User' | 'Post') {
  return {
    context: getTestContext(),
    state: createCollectionFor(modelName).collection.where({ id: 1 }).state,
    modelName,
    namespaceId: 'public',
  };
}

function printUpdate(
  input: Record<string, unknown>,
  modelName: 'User' | 'Post' = 'User',
  set: Record<string, unknown> = {},
): string {
  return printGraph(
    updateFirstGraph(firstRowOf(modelName), set, parsed(modelName, input).relationMutations),
  );
}

describe('updateFirst() and deleteFirst() on a relation the child holds the key for', () => {
  it('updates the first child the filter matches, found among the children of the parent', () => {
    expect(
      printUpdate({
        posts: (posts: SingleRowMutator) =>
          posts.where({ title: 'Draft' }).updateFirst({ views: 5 }),
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Find posts where title = 'Draft' limit 1 <- FilterData n1 (id->user_id)",
        "n3 Update posts set views = 5 where title = 'Draft' <- FilterData n2 (id->id), FilterData n1 (id->user_id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it('deletes the first child the filter matches, after the Update of the parent', () => {
    expect(
      printUpdate(
        { posts: (posts: SingleRowMutator) => posts.where({ title: 'Draft' }).deleteFirst() },
        'User',
        { name: 'Ada' },
      ),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Update users set name = 'Ada' where id = 1",
        "n3 Find posts where title = 'Draft' limit 1 <- FilterData n2 (id->user_id)",
        "n4 Delete posts where title = 'Draft' <- FilterData n3 (id->id), FilterData n2 (id->user_id)",
        'result: n2',
      ].join('\n'),
    );
  });

  it('updates and deletes the linked row of a to-one relation, narrowed by where()', () => {
    expect(
      printUpdate({
        profile: (profile: SingleRowMutator) => profile.updateFirst({ bio: 'New' }),
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        'n2 Find profiles limit 1 <- FilterData n1 (id->user_id)',
        "n3 Update profiles set bio = 'New' <- FilterData n2 (id->id), FilterData n1 (id->user_id)",
        'result: n1',
      ].join('\n'),
    );
    expect(
      printUpdate({
        profile: (profile: SingleRowMutator) => profile.where({ bio: 'Old' }).deleteFirst(),
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Find profiles where bio = 'Old' limit 1 <- FilterData n1 (id->user_id)",
        "n3 Delete profiles where bio = 'Old' <- FilterData n2 (id->id), FilterData n1 (id->user_id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it('adds the operations on one relation in array order', () => {
    expect(
      printUpdate({
        posts: (posts: SingleRowMutator) => [
          posts.where({ id: 10 }).deleteFirst(),
          posts.where({ id: 11 }).updateFirst({ views: 1 }),
        ],
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        'n2 Find posts where id = 10 limit 1 <- FilterData n1 (id->user_id)',
        'n3 Delete posts where id = 10 <- FilterData n2 (id->id), FilterData n1 (id->user_id)',
        'n4 Find posts where id = 11 limit 1 <- FilterData n1 (id->user_id)',
        'n5 Update posts set views = 1 where id = 11 <- FilterData n4 (id->id), FilterData n1 (id->user_id)',
        'result: n1',
      ].join('\n'),
    );
  });
});

describe('updateFirst() and deleteFirst() on a many-to-many relation', () => {
  it('finds the first related row the filter matches through the junction, then writes it by key', () => {
    expect(
      printUpdate({
        tags: (tags: SingleRowMutator) => [
          tags.where({ name: 'SQL' }).updateFirst({ name: 'Postgres' }),
          tags.where({ name: 'Go' }).deleteFirst(),
        ],
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Find tags where name = 'SQL' limit 1 <- JunctionFilterData n1 (id->user_id; user_tags tag_id->id)",
        "n3 Update tags set name = 'Postgres' where name = 'SQL' <- FilterData n2 (id->id), JunctionFilterData n1 (id->user_id; user_tags tag_id->id)",
        "n4 Find tags where name = 'Go' limit 1 <- JunctionFilterData n1 (id->user_id; user_tags tag_id->id)",
        "n5 Delete tags where name = 'Go' <- FilterData n4 (id->id), JunctionFilterData n1 (id->user_id; user_tags tag_id->id)",
        'result: n1',
      ].join('\n'),
    );
  });
});

describe('updateFirst() and deleteFirst() on a relation the parent holds the key for', () => {
  it('updates the linked row, found through the key the parent holds', () => {
    expect(
      printUpdate({
        invitedBy: (inviter: SingleRowMutator) =>
          inviter.where({ name: 'Grace' }).updateFirst({ name: 'Grace H.' }),
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Find users where name = 'Grace' limit 1 <- JunctionFilterData n1 (id->id; users invited_by_id->id)",
        "n3 Update users set name = 'Grace H.' where name = 'Grace' <- FilterData n2 (id->id), JunctionFilterData n1 (id->id; users invited_by_id->id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it("reads the key of the linked row from the rows the parent's Update matched", () => {
    expect(
      printUpdate(
        { invitedBy: (inviter: SingleRowMutator) => inviter.updateFirst({ name: 'Grace H.' }) },
        'User',
        { name: 'Ada' },
      ),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Update users set name = 'Ada' where id = 1",
        'n3 Find users limit 1 <- JunctionFilterData n2 (id->id; users invited_by_id->id)',
        "n4 Update users set name = 'Grace H.' <- FilterData n3 (id->id), JunctionFilterData n2 (id->id; users invited_by_id->id)",
        'n5 Find users <- FilterData n2 (id->id)',
        'result: n5',
      ].join('\n'),
    );
  });

  it('deletes the linked row after the parent writes its own values', () => {
    expect(
      printUpdate({ invitedBy: (inviter: SingleRowMutator) => inviter.deleteFirst() }, 'User', {
        name: 'Ada',
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Update users set name = 'Ada' where id = 1",
        'n3 Find users limit 1 <- JunctionFilterData n2 (id->id; users invited_by_id->id)',
        'n4 Update users set invited_by_id = null <- FilterData n2 (id->id), FilterData n3 (id->invited_by_id)',
        'n5 Delete users <- FilterData n3 (id->id)',
        'n6 Find users <- FilterData n2 (id->id)',
        'result: n6',
      ].join('\n'),
    );
  });

  it('finds the linked row, sets the key of the parent to null only if it found one, then deletes it', () => {
    expect(
      printUpdate({
        invitedBy: (inviter: SingleRowMutator) => inviter.where({ name: 'Grace' }).deleteFirst(),
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        "n2 Find users where name = 'Grace' limit 1 <- JunctionFilterData n1 (id->id; users invited_by_id->id)",
        'n3 Update users set invited_by_id = null <- FilterData n1 (id->id), FilterData n2 (id->invited_by_id)',
        'n4 Delete users <- FilterData n2 (id->id)',
        'n5 Find users <- FilterData n1 (id->id)',
        'result: n5',
      ].join('\n'),
    );
  });

  it.each([
    ['updateFirst', (inviter: SingleRowMutator) => inviter.updateFirst({ name: 'Grace H.' })],
    ['deleteFirst', (inviter: SingleRowMutator) => inviter.deleteFirst()],
  ])(
    "runs no %s of the linked row when the parent's Update matches no row",
    async (_, invitedBy) => {
      const runtime = createMockRuntime();
      runtime.setNextResults([[]]);
      const users = firstRowOf('User');
      const graph = updateFirstGraph(
        users,
        { name: 'Ada' },
        parsed('User', { invitedBy }).relationMutations,
      );

      const rows = await queryGraph(graph, { runtime, context: users.context }, users).toArray();

      expect({
        rows,
        statements: runtime.executions.map(({ operation, plan }) =>
          'ast' in plan ? `${operation} ${plan.ast.kind}` : operation,
        ),
      }).toEqual({ rows: [], statements: ['query update'] });
    },
  );
});

describe('rejections of updateFirst() and deleteFirst() on a relation', () => {
  it.each([
    [
      'updateFirst() without where() on a to-many relation',
      'User',
      { posts: (posts: SingleRowMutator) => posts.updateFirst({ views: 1 }) },
      'ORM.WHERE_MISSING',
      'Cannot updateFirst Post through the relation posts: it has no filter',
      { model: 'Post', method: 'updateFirst', relation: 'posts' },
    ],
    [
      'deleteFirst() without where() on a to-many relation',
      'User',
      { posts: (posts: SingleRowMutator) => posts.deleteFirst() },
      'ORM.WHERE_MISSING',
      'Cannot deleteFirst Post through the relation posts: it has no filter',
      { model: 'Post', method: 'deleteFirst', relation: 'posts' },
    ],
    [
      'deleteFirst() after where() with an empty filter on a to-many relation',
      'User',
      { posts: (posts: SingleRowMutator) => posts.where({}).deleteFirst() },
      'ORM.WHERE_MISSING',
      'Cannot deleteFirst Post through the relation posts: it has no filter',
      { model: 'Post', method: 'deleteFirst', relation: 'posts' },
    ],
    [
      'updateFirst() after where() with an empty and() on a to-many relation',
      'User',
      { posts: (posts: SingleRowMutator) => posts.where(() => and()).updateFirst({ views: 1 }) },
      'ORM.WHERE_MISSING',
      'Cannot updateFirst Post through the relation posts: it has no filter',
      { model: 'Post', method: 'updateFirst', relation: 'posts' },
    ],
    [
      'deleteAll() after where() with an empty filter on a to-many relation',
      'User',
      { posts: (posts: SingleRowMutator) => posts.where({}).deleteAll() },
      'ORM.WHERE_MISSING',
      'Cannot deleteAll Post through the relation posts: its where has no conditions',
      { model: 'Post', method: 'deleteAll', relation: 'posts' },
    ],
    [
      'updateAll() after where() with an empty and() on a to-many relation',
      'User',
      { posts: (posts: SingleRowMutator) => posts.where(() => and()).updateAll({ views: 1 }) },
      'ORM.WHERE_MISSING',
      'Cannot updateAll Post through the relation posts: its where has no conditions',
      { model: 'Post', method: 'updateAll', relation: 'posts' },
    ],
    [
      'updateFirst() data that sets the link to the parent',
      'User',
      { posts: (posts: SingleRowMutator) => posts.where({ id: 10 }).updateFirst({ userId: 2 }) },
      'ORM.ARGUMENT_INVALID',
      'updateFirst() nested mutation for relation "posts" cannot set "userId", which links the related rows to their parent',
      { kind: 'updateFirst', relation: 'posts', problem: 'parent-link-column', fields: ['userId'] },
    ],
    [
      'deleteFirst() without where() on a many-to-many relation',
      'User',
      { tags: (tags: SingleRowMutator) => tags.deleteFirst() },
      'ORM.WHERE_MISSING',
      'Cannot deleteFirst Tag through the relation tags: it has no filter',
      { model: 'Tag', method: 'deleteFirst', relation: 'tags' },
    ],
    [
      'deleteFirst() on a relation the parent holds a required key for',
      'Post',
      { author: (author: SingleRowMutator) => author.deleteFirst() },
      'ORM.OPERATION_UNSUPPORTED',
      'deleteFirst() nested mutation for relation "author" cannot set "userId" of model "Post" to null, because the foreign key is required',
      {
        kind: 'deleteFirst',
        relation: 'author',
        reason: 'required-foreign-key',
        model: 'Post',
        fields: ['userId'],
      },
    ],
  ] as const)('rejects %s while the graph is built', (_, modelName, input, code, message, meta) => {
    expect(() => printUpdate(input, modelName)).toThrow(
      expect.objectContaining({ code, message, meta }),
    );
  });

  it('changes every related row with updateAll() or deleteAll() without where(), and the same after where(all())', () => {
    const without = printUpdate({
      posts: (posts: SingleRowMutator) => [posts.updateAll({ views: 1 }), posts.deleteAll()],
    });
    expect(without).toContain('Delete posts <- FilterData n1 (id->user_id)');
    expect(
      printUpdate({
        posts: (posts: SingleRowMutator) => [
          posts.where(all()).updateAll({ views: 1 }),
          posts.where(all()).deleteAll(),
        ],
      }),
    ).toBe(without);
  });

  it.each([
    [
      'posts',
      'Post',
      'updateFirst',
      (posts: SingleRowMutator) => posts.where(all()).updateFirst({ views: 1 }),
    ],
    ['posts', 'Post', 'deleteFirst', (posts: SingleRowMutator) => posts.where(all()).deleteFirst()],
    [
      'tags',
      'Tag',
      'updateFirst',
      (tags: SingleRowMutator) => tags.where(all()).updateFirst({ name: 'x' }),
    ],
    ['tags', 'Tag', 'deleteFirst', (tags: SingleRowMutator) => tags.where(all()).deleteFirst()],
  ] as const)(
    'refuses %s %s %s after where(all()), which names no related row',
    (relation, model, method, write) => {
      expect(() => printUpdate({ [relation]: write })).toThrow(
        expect.objectContaining({
          code: 'ORM.WHERE_MISSING',
          message: `Cannot ${method} ${model} through the relation ${relation}: it has no filter`,
          nextActions: [
            {
              kind: 'user-choice',
              label: `Call where with a condition that names the related row to change, such as where({ id }), before ${method}. where(all()) names no row.`,
            },
          ],
          meta: { model, method, relation },
        }),
      );
    },
  );

  it.each([
    ['create', (inviter: LinkMutator) => inviter.create({ id: 9, name: 'Nia', email: 'nia@x.io' })],
    ['connect', (inviter: LinkMutator) => inviter.connect({ id: 2 })],
    ['disconnect', (inviter: LinkMutator) => inviter.disconnect()],
    ['updateFirst', (inviter: LinkMutator) => inviter.updateFirst({ name: 'Grace H.' })],
    ['deleteFirst', (inviter: LinkMutator) => inviter.deleteFirst()],
  ])(
    'rejects updateFirst() data that sets the foreign key of a relation together with %s() on it',
    (_, invitedBy) => {
      expect(() => printUpdate({ invitedBy }, 'User', { name: 'Ada', invitedById: 3 })).toThrow(
        expect.objectContaining({
          code: 'ORM.ARGUMENT_INVALID',
          message:
            'updateFirst() data sets "invitedById", the foreign key of relation "invitedBy", and also has a callback on "invitedBy"; set the foreign key or use the callback',
          meta: {
            relation: 'invitedBy',
            problem: 'foreign-key-with-relation-mutation',
            fields: ['invitedById'],
          },
        }),
      );
    },
  );

  it('accepts updateFirst() data that leaves the foreign key of a relation with a callback undefined', () => {
    expect(
      printUpdate({ invitedBy: (inviter: LinkMutator) => inviter.disconnect() }, 'User', {
        invitedById: undefined,
      }),
    ).toBe(
      [
        'n1 Find users where id = 1',
        'n2 Update users set invited_by_id = null where id = 1',
        'result: n2',
      ].join('\n'),
    );
  });

  it('rejects an updateFirst or deleteFirst descriptor without a state or data as an invalid descriptor', () => {
    for (const descriptor of [{ kind: 'deleteFirst' }, { kind: 'updateFirst', state: {} }]) {
      expect(() => printUpdate({ profile: () => descriptor })).toThrow(
        expect.objectContaining({
          code: 'ORM.ARGUMENT_INVALID',
          meta: expect.objectContaining({ relation: 'profile', problem: 'invalid-descriptor' }),
        }),
      );
    }
  });

  it('rejects updateFirst() inside create()', () => {
    const target = {
      context: getTestContext(),
      state: createCollectionFor('User').collection.state,
      modelName: 'User',
      namespaceId: 'public',
    };
    const input = {
      id: 1,
      name: 'Ada',
      email: 'ada@example.com',
      profile: (profile: SingleRowMutator) => profile.updateFirst({ bio: 'New' }),
    };

    expect(() => createGraph(target, parsed('User', input))).toThrow(
      expect.objectContaining({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message: 'updateFirst() is only supported in updateFirst() nested mutations',
        meta: { kind: 'updateFirst', relation: 'profile' },
      }),
    );
  });
});
