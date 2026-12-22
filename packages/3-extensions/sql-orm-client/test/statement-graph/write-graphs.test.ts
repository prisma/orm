import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../../src/collection-tables';
import { parseMutationInput } from '../../src/relation-mutations';
import {
  createAllGraph,
  createGraph,
  deleteAllGraph,
  deleteFirstGraph,
  updateAllGraph,
  updateFirstGraph,
  upsertGraph,
} from '../../src/statement-graph/collection-graphs';
import type { Graph } from '../../src/statement-graph/graph';
import { executeGraph, queryGraph } from '../../src/statement-graph/run-graph';
import { updateValuesOf } from '../../src/statement-graph/storage-rows';
import { emptyState, type RelationMutator } from '../../src/types';
import {
  baseContract,
  createCollectionFor,
  relatedCollectionOf,
  withoutCapabilityKeys,
  withReturningCapability,
} from '../collection-fixtures';
import {
  buildMixedPolyContract,
  buildTestContextFromContract,
  createMockRuntime,
  deserializeTestContract,
  getTestContext,
  storedTestContract,
  withCapabilities,
} from '../helpers';
import { generatedContext } from './generated-keys-contract';
import { printGraph } from './print-graph';

function baseOnly(base: Readonly<Record<string, unknown>>) {
  return { base, variant: {}, variantTable: undefined };
}

type Mutator = RelationMutator<Contract<SqlStorage>, string>;

const withReturning = getTestContext();
const withoutReturning = {
  ...getTestContext(),
  contract: withoutCapabilityKeys(baseContract, ['returning']),
};
const withoutConflictTarget = {
  ...getTestContext(),
  contract: withoutCapabilityKeys(baseContract, ['returning', 'insertOnConflictTarget']),
};
const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };
const grace = { id: 2, name: 'Grace', email: 'grace@example.com' };

function usersOf(context: typeof withReturning, includePosts = false) {
  const users = createCollectionFor('User', context.contract).collection.where({ name: 'Ada' });
  const state = includePosts ? users.include('posts').state : users.state;
  return { context, state, modelName: 'User', namespaceId: 'public' };
}

/** The collection a create runs on: a filter would add a check of the written rows, which filtered-writes-graph.test.ts covers. */
function allUsersOf(context: typeof withReturning, includePosts = false) {
  const users = createCollectionFor('User', context.contract).collection;
  const state = includePosts ? users.include('posts').state : users.state;
  return { context, state, modelName: 'User', namespaceId: 'public' };
}

function parsed(context: typeof withReturning, data: Record<string, unknown>) {
  return parseMutationInput(
    context.contract,
    'public',
    'User',
    data as never,
    relatedCollectionOf(context),
  );
}

function asRun(graph: Graph, state = false): string {
  graph.removeUnreadFinds();
  return printGraph(graph, { state });
}

function generatedTarget(
  modelName:
    | 'Counter'
    | 'CodedCounter'
    | 'PartlyCodedCounter'
    | 'LowerCodedCounter'
    | 'Note'
    | 'Owner',
) {
  return {
    context: generatedContext,
    state: emptyState(createCollectionTables(generatedContext.contract, 'public', modelName)),
    modelName,
    namespaceId: 'public',
  };
}

function generatedCreate(modelName: 'Note' | 'Owner', data: Record<string, unknown>) {
  return createGraph(
    generatedTarget(modelName),
    parseMutationInput(
      generatedContext.contract,
      'public',
      modelName,
      data as never,
      relatedCollectionOf(generatedContext),
    ),
  );
}

async function refusalOf(
  graph: Graph,
  target: Parameters<typeof queryGraph>[2] = generatedTarget('Counter'),
) {
  const runtime = createMockRuntime();
  const error = await queryGraph(graph, { runtime, context: target.context }, target)
    .toArray()
    .catch((caught: unknown) => caught);
  return { error, executions: runtime.executions };
}

function lines(...printed: string[]): string {
  return printed.join('\n');
}

const nestedCreate = {
  ...ada,
  invitedBy: (inviter: Mutator) => inviter.create(grace),
  posts: (posts: Mutator) => posts.create([{ id: 10, title: 'Hello', views: 0 }]),
};
const nestedUpdate = { posts: (posts: Mutator) => posts.connect({ id: 10 }) };

describe('write graphs as they run, on a contract with returning', () => {
  const context = withReturning;

  it('create() is one Insert that returns the row', () => {
    expect(asRun(createGraph(allUsersOf(context), parsed(context, ada)))).toBe(
      lines('n1 Insert users', 'result: n1'),
    );
  });

  it('create() with includes reads its row back by key with its includes, after the Insert', () => {
    expect(asRun(createGraph(allUsersOf(context, true), parsed(context, ada)), true)).toBe(
      lines(
        'n1 State users',
        'n2 Insert users <- state n1',
        'n3 State users <- state n2',
        'n4 State posts',
        'n5 FindByKeys users by (id) for create <- Rows n2, state n3, state n4',
        'result: n5',
      ),
    );
  });

  it('create() with relation operations inserts the related rows around the row', () => {
    expect(asRun(createGraph(allUsersOf(context), parsed(context, nestedCreate)))).toBe(
      lines(
        'n1 Insert users',
        'n2 Insert users <- PayloadData n1 (id->invited_by_id)',
        'n3 Insert posts <- PayloadData n2 (id->user_id)',
        'result: n2',
      ),
    );
  });

  it('createAll() is one Insert that returns the rows, and createAndCount() the Insert alone', () => {
    expect({
      rows: asRun(createAllGraph(allUsersOf(context), [ada, grace], undefined, 'rows')),
      count: asRun(createAllGraph(allUsersOf(context), [ada, grace], undefined, 'count')),
    }).toEqual({
      rows: lines('n1 Insert users 2 rows', 'result: n1'),
      count: lines('n1 Insert users 2 rows', 'result: n1'),
    });
  });

  it('upsert() is one Insert that returns the row', () => {
    expect(asRun(upsertGraph(allUsersOf(context), ada, { name: 'Ada L.' }, ['email']))).toBe(
      lines('n1 Insert users on conflict (email) do update', 'result: n1'),
    );
  });

  it('updateAll() is one Update, and updateAndCount() too', () => {
    expect({
      rows: asRun(updateAllGraph(usersOf(context), baseOnly({ name: 'Grace' }), 'rows')),
      count: asRun(updateAllGraph(usersOf(context), baseOnly({ name: 'Grace' }), 'count')),
    }).toEqual({
      rows: lines("n1 Update users set name = 'Grace' where name = 'Ada'", 'result: n1'),
      count: lines("n1 Update users set name = 'Grace' where name = 'Ada'", 'result: n1'),
    });
  });

  it('updateFirst() finds the row and updates it, and the Update returns it', () => {
    expect(asRun(updateFirstGraph(usersOf(context), { name: 'Grace' }))).toBe(
      lines(
        "n1 Find users where name = 'Ada' limit 1",
        "n2 Update users set name = 'Grace' <- FilterData n1 (id->id)",
        'result: n2',
      ),
    );
  });

  it('updateFirst() with relation operations runs them with the key of the Update', () => {
    expect(
      asRun(
        updateFirstGraph(
          usersOf(context),
          { name: 'Grace' },
          parsed(context, nestedUpdate).relationMutations,
        ),
      ),
    ).toBe(
      lines(
        "n1 Find users where name = 'Ada' limit 1",
        "n2 Update users set name = 'Grace' <- FilterData n1 (id->id)",
        'n3 Update posts set nothing where id = 10 <- PayloadData n2 (id->user_id)',
        'result: n2',
      ),
    );
  });

  it('updateFirst() after distinct with only a relation callback takes no lock', () => {
    const users = createCollectionFor('User', context.contract)
      .collection.where({ name: 'Ada' })
      .orderBy((user) => user.id.asc())
      .distinct('email');
    const target = { context, state: users.state, modelName: 'User', namespaceId: 'public' };
    expect(
      asRun(updateFirstGraph(target, {}, parsed(context, nestedUpdate).relationMutations)),
    ).toMatchInlineSnapshot(`
      "n1 Find users where __prisma_distinct_rn = 1 order by id asc limit 1
      n2 Update posts set nothing where id = 10 <- PayloadData n1 (id->user_id)
      result: n1"
    `);
  });

  it('deleteAll() is one Delete, and deleteAndCount() too', () => {
    expect({
      rows: asRun(deleteAllGraph(usersOf(context), 'rows')),
      count: asRun(deleteAllGraph(usersOf(context), 'count')),
    }).toEqual({
      rows: lines("n1 Delete users where name = 'Ada'", 'result: n1'),
      count: lines("n1 Delete users where name = 'Ada'", 'result: n1'),
    });
  });

  it('deleteFirst() finds the row, deletes it, and returns it only if the Delete removed it', () => {
    expect(asRun(deleteFirstGraph(usersOf(context)))).toBe(
      lines(
        "n1 Find users where name = 'Ada' limit 1",
        'n2 Delete users <- FilterData n1 (id->id)',
        'n3 DeletedRows <- WholeRows n1, Rows n2',
        'result: n3',
      ),
    );
  });
});

describe('write graphs as they run, on a contract without returning', () => {
  const context = withoutReturning;

  it('create() inserts the row and reads it back by key', () => {
    expect(asRun(createGraph(allUsersOf(context), parsed(context, ada)))).toBe(
      lines('n1 Insert users', 'n2 FindByKeys users by (id) for create <- Rows n1', 'result: n2'),
    );
  });

  it('create() with relation operations reads back the rows later nodes and the result read, after the writes they read', () => {
    expect(asRun(createGraph(allUsersOf(context, true), parsed(context, nestedCreate)), true)).toBe(
      lines(
        'n1 State users',
        'n2 Insert users <- state n1',
        'n3 State users <- state n2',
        'n4 FindByKeys users by (id) for create <- Rows n2, state n3',
        'n5 Insert users <- PayloadData n4 (id->invited_by_id), state n3',
        'n6 State users <- state n5',
        'n7 State posts',
        'n8 Insert posts <- PayloadData n5 (id->user_id), state n7',
        'n9 State posts <- state n8',
        'n10 FindByKeys users by (id) for create <- Rows n5, state n6, state n9',
        'result: n10',
      ),
    );
  });

  it('createAll() inserts the rows and reads them back by key, and createAndCount() only inserts', () => {
    expect({
      rows: asRun(createAllGraph(allUsersOf(context), [ada, grace], undefined, 'rows')),
      count: asRun(createAllGraph(allUsersOf(context), [ada, grace], undefined, 'count')),
    }).toEqual({
      rows: lines(
        'n1 Insert users 2 rows',
        'n2 FindByKeys users by (id) for createAll <- Rows n1',
        'result: n2',
      ),
      count: lines('n1 Insert users 2 rows', 'result: n1'),
    });
  });

  it('createAll() that skips conflicting rows is refused before running anything, and createAndCount() counts', async () => {
    const target = allUsersOf(context);
    const runtime = createMockRuntime();
    runtime.setNextStats([{ affectedRows: 1 }]);
    const count = createAllGraph(target, [ada], { columns: [] }, 'count');

    expect({
      rows: await refusalOf(createAllGraph(target, [ada], { columns: [] }, 'rows'), target),
      count: await executeGraph(count, { runtime, context }),
    }).toMatchObject({
      rows: {
        error: {
          code: 'ORM.CAPABILITY_MISSING',
          message:
            '`create()` with onConflict "skip" on model "User" is unavailable: your contract declares no dependency on `db.returning`. Without it the rows are read back by key, which finds a skipped row\'s existing match. Use createAndCount() to skip conflicting rows. To enable it, add `db.returning` to your contract\'s required capabilities.',
          meta: { capability: 'returning', action: 'create()' },
        },
        executions: [],
      },
      count: { affectedRows: 1 },
    });
  });

  it('create() and createAll() of a row whose key gets a database default that is not auto-increment are refused before running anything', async () => {
    const notes = generatedTarget('Note');
    const refusal = {
      error: {
        code: 'ORM.CAPABILITY_MISSING',
        meta: { capability: 'returning', action: 'create()' },
      },
      executions: [],
    };

    expect({
      create: await refusalOf(generatedCreate('Note', { body: 'a' }), notes),
      createAll: await refusalOf(createAllGraph(notes, [{ body: 'a' }], undefined, 'rows'), notes),
    }).toMatchObject({ create: refusal, createAll: refusal });
  });

  it('create() inserts a child create nothing reads whose key a database default other than auto-increment fills', () => {
    const folders = (mutator: Mutator) => mutator.create([{ name: 'docs' }]);

    expect(asRun(generatedCreate('Owner', { id: 1, folders }))).toBe(
      lines(
        'n1 Insert owners',
        'n2 Insert folders <- PayloadData n1 (id->owner_id)',
        'n3 FindByKeys owners by (id) for create <- Rows n1',
        'result: n3',
      ),
    );
  });

  it('create() with a child create whose own child creates read its database-default key is refused before running anything', async () => {
    const pages = (mutator: Mutator) => mutator.create([{ id: 1 }]);
    const folders = (mutator: Mutator) => mutator.create([{ name: 'docs', pages }]);

    expect(
      await refusalOf(generatedCreate('Owner', { id: 1, folders }), generatedTarget('Owner')),
    ).toMatchObject({
      error: {
        code: 'ORM.CAPABILITY_MISSING',
        message: expect.stringContaining(
          '`create()` on model "Folder" is unavailable: your contract declares no dependency on `db.returning`. It cannot find the row it inserts',
        ),
      },
      executions: [],
    });
  });

  it('upsert() reads its row back by the conflict columns', () => {
    expect(asRun(upsertGraph(allUsersOf(context), ada, { name: 'Ada L.' }, ['email']))).toBe(
      lines(
        'n1 Insert users on conflict (email) do update',
        'n2 FindByKeys users by (email) for upsert <- Rows n1',
        'result: n2',
      ),
    );
  });

  it('upsert() without insertOnConflictTarget names no conflict columns and reads the row back by the create values', () => {
    expect(
      asRun(
        upsertGraph(generatedTarget('Counter'), { label: 'a', slug: 'a' }, { label: 'b' }, [
          'slug',
        ]),
      ),
    ).toBe(
      lines(
        'n1 Insert counters on conflict do update',
        'n2 FindByKeys counters by (slug) for upsert <- Rows n1',
        'result: n2',
      ),
    );
  });

  it('upsert() without insertOnConflictTarget is refused when the create values can collide on another unique key', () => {
    expect(() =>
      upsertGraph(allUsersOf(withoutConflictTarget), ada, { name: 'b' }, ['email']),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.CAPABILITY_MISSING',
        meta: expect.objectContaining({ capability: 'insertOnConflictTarget' }),
      }),
    );
  });

  it.each([
    ['a unique index over plain columns', 'CodedCounter', '(code)'],
    ['a partial unique index, which may cover the row', 'PartlyCodedCounter', '(code)'],
    [
      'an expression unique index, whose values it cannot tell',
      'LowerCodedCounter',
      '(lower(code))',
    ],
  ] as const)(
    'upsert() without insertOnConflictTarget is refused when the create values can collide on %s',
    (_case, modelName, key) => {
      expect(() =>
        upsertGraph(generatedTarget(modelName), { slug: 'a', code: 'x' }, { code: 'y' }, ['slug']),
      ).toThrow(
        expect.objectContaining({
          code: 'ORM.CAPABILITY_MISSING',
          message: expect.stringContaining(
            `can also collide on ${key}, which would update a row other than the one conflictOn names`,
          ),
        }),
      );
    },
  );

  it.each([
    ['updates a conflict column', { label: 'a', slug: 'a' }, { slug: 'b' }],
    ['gives a conflict column no create value', { label: 'a' }, { label: 'b' }],
  ])('upsert() that %s is refused before running anything', async (_case, create, update) => {
    expect(
      await refusalOf(upsertGraph(generatedTarget('Counter'), create, update, ['slug'])),
    ).toMatchObject({
      error: {
        code: 'ORM.CAPABILITY_MISSING',
        meta: { capability: 'returning', action: 'upsert()' },
      },
      executions: [],
    });
  });

  it('updateAll() finds the keys, updates and reads the rows back, and updateAndCount() only updates', () => {
    expect({
      rows: asRun(updateAllGraph(usersOf(context), baseOnly({ name: 'Grace' }), 'rows')),
      count: asRun(updateAllGraph(usersOf(context), baseOnly({ name: 'Grace' }), 'count')),
    }).toEqual({
      rows: lines(
        "n1 Find users where name = 'Ada'",
        "n2 Update users set name = 'Grace' where name = 'Ada' <- FilterData n1 (id->id)",
        'n3 Find users <- FilterData n2 (id->id)',
        'result: n3',
      ),
      count: lines("n1 Update users set name = 'Grace' where name = 'Ada'", 'result: n1'),
    });
  });

  it('updateFirst() with relation operations runs them, then reads the row back by the key the Update gives, after the writes', () => {
    expect(
      asRun(
        updateFirstGraph(
          usersOf(context, true),
          { id: 5, name: 'Grace' },
          parsed(context, nestedUpdate).relationMutations,
        ),
        true,
      ),
    ).toBe(
      lines(
        'n1 State users',
        "n2 Find users where name = 'Ada' limit 1 <- state n1",
        "n3 Update users set id = 5, name = 'Grace' <- FilterData n2 (id->id), state n1",
        'n4 State users <- state n3',
        'n5 State posts',
        'n6 Update posts set nothing where id = 10 <- PayloadData n3 (id->user_id), state n5',
        'n7 State posts <- state n6',
        'n8 Find users <- FilterData n3 (id->id), state n4, state n7',
        'result: n8',
      ),
    );
  });

  it('deleteAll() and deleteFirst() read the rows before deleting the rows they found by key, and deleteAndCount() only deletes', () => {
    expect({
      all: asRun(deleteAllGraph(usersOf(context, true), 'rows'), true),
      first: asRun(deleteFirstGraph(usersOf(context)), true),
      count: asRun(deleteAllGraph(usersOf(context), 'count')),
    }).toEqual({
      all: lines(
        'n1 State users',
        'n2 State posts',
        "n3 Find users where name = 'Ada' <- state n1, state n2",
        "n4 Delete users where name = 'Ada' <- FilterData n3 (id->id), state n1",
        'n5 State users <- state n4',
        'result: n3',
      ),
      first: lines(
        'n1 State users',
        "n2 Find users where name = 'Ada' limit 1 <- state n1",
        'n3 Delete users <- FilterData n2 (id->id), state n1',
        'n4 State users <- state n3',
        'result: n2',
      ),
      count: lines("n1 Delete users where name = 'Ada'", 'result: n1'),
    });
  });
});

describe('write graphs of a polymorphic base model with a variant in its own table', () => {
  const contract = withReturningCapability(buildMixedPolyContract());
  const context = { ...getTestContext(), contract };
  const tasks = createCollectionFor('Task' as never, contract).collection.where({ title: 'Crash' });
  const target = { context, state: tasks.state, modelName: 'Task', namespaceId: 'public' };

  it('reads the rows back with the variant joins after updateAll()', () => {
    expect(asRun(updateAllGraph(target, baseOnly({ title: 'Crash!' }), 'rows'))).toBe(
      lines(
        "n1 Update tasks set title = 'Crash!' where title = 'Crash'",
        'n2 Find tasks <- FilterData n1 (id->id)',
        'result: n2',
      ),
    );
  });

  it('an update applies the update defaults of both tables a row of the variant lives in', () => {
    const stored = storedTestContract(contract);
    const tables = (
      stored as {
        storage: {
          namespaces: { public: { entries: { table: Record<string, { columns: object }> } } };
        };
      }
    ).storage.namespaces.public.entries.table;
    const stamp = { many: false, dataType: 'pg/text', codecId: 'pg/text@1', nullable: true };
    for (const table of ['tasks', 'features']) {
      tables[table] = { ...tables[table], columns: { ...tables[table]?.columns, stamped: stamp } };
    }
    const models = (
      stored as {
        domain: {
          namespaces: Record<
            string,
            {
              models: Record<string, { fields: object; storage: { fields: object } }>;
            }
          >;
        };
      }
    ).domain.namespaces['public']?.models;
    const stampField = {
      many: false,
      nullable: true,
      type: { kind: 'scalar', codecId: 'pg/text@1' },
    };
    for (const [model, field] of [
      ['Task', 'taskStamp'],
      ['Feature', 'featureStamp'],
    ] as const) {
      const definition = models?.[model];
      if (definition !== undefined) {
        definition.fields = { ...definition.fields, [field]: stampField };
        definition.storage.fields = {
          ...definition.storage.fields,
          [field]: { column: 'stamped' },
        };
      }
    }
    stored['execution'] = {
      executionHash: 'stamped',
      mutations: {
        defaults: ['tasks', 'features'].map((entry) => ({
          onUpdate: { id: 'stamp', kind: 'generator' },
          ref: { entry, field: 'stamped', namespace: 'public' },
        })),
      },
    };
    const stamping = deserializeTestContract(stored);
    const stampingContext = buildTestContextFromContract(stamping, {
      mutationDefaultGenerators: [{ id: 'stamp', generate: () => 'now', stability: 'query' }],
    });
    const features = createCollectionFor('Task' as never, stamping)
      .collection.variant('feature' as never)
      .where({ title: 'Dark mode' } as never);
    const narrowed = {
      context: stampingContext,
      state: features.state,
      modelName: 'Task',
      namespaceId: 'public',
    };
    expect({
      title: asRun(updateAllGraph(narrowed, updateValuesOf(narrowed, { title: 'X' }), 'count')),
      priority: asRun(updateAllGraph(narrowed, updateValuesOf(narrowed, { priority: 2 }), 'count')),
      first: asRun(updateFirstGraph(narrowed, { title: 'X' })),
    }).toMatchInlineSnapshot(`
      {
        "first": "n1 Find tasks where type = 'feature' and title = 'Dark mode' limit 1 for update
      n2 Update tasks set title = 'X', stamped = 'now' <- FilterData n1 (id->id)
      n3 Update features set stamped = 'now' <- FilterData n2 (id->id)
      n4 Find tasks <- FilterData n2 (id->id)
      result: n4",
        "priority": "n1 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) for update
      n2 Update tasks set stamped = 'now' where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) <- FilterData n1 (id->id)
      n3 Update features set priority = 2, stamped = 'now' <- FilterData n2 (id->id)
      result: n2",
        "title": "n1 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) for update
      n2 Update tasks set title = 'X', stamped = 'now' where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) <- FilterData n1 (id->id)
      n3 Update features set stamped = 'now' <- FilterData n2 (id->id)
      result: n2",
      }
    `);
  });

  it('updateFirst() after distinct finds the rows again, locked, before writing both tables', () => {
    const features = createCollectionFor('Task' as never, contract)
      .collection.variant('feature' as never)
      .where({ title: 'Dark mode' } as never)
      .orderBy(((task: { id: { asc(): unknown } }) => task.id.asc()) as never)
      .distinct('title' as never);
    const narrowed = { context, state: features.state, modelName: 'Task', namespaceId: 'public' };
    expect(
      asRun(updateFirstGraph(narrowed, { title: 'Dark theme', priority: 2 })),
    ).toMatchInlineSnapshot(`
      "n1 Find tasks where __prisma_distinct_rn = 1 order by id asc limit 1
      n2 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) for update <- FilterData n1 (id->id)
      n3 Update tasks set title = 'Dark theme' <- FilterData n2 (id->id)
      n4 Update features set priority = 2 <- FilterData n3 (id->id)
      n5 Find tasks <- FilterData n3 (id->id)
      result: n5"
    `);
  });

  it('without db.forUpdate, keeps the filter on the base UPDATE and writes the variant table by its keys', () => {
    const unlocking = withCapabilities(
      contract,
      contract.requiredCapabilities.filter((capability) => capability !== 'db.forUpdate'),
    );
    const features = createCollectionFor('Task' as never, unlocking)
      .collection.variant('feature' as never)
      .where({ title: 'Dark mode' } as never);
    const narrowed = {
      context: { ...context, contract: unlocking },
      state: features.state,
      modelName: 'Task',
      namespaceId: 'public',
    };
    expect(
      asRun(
        updateAllGraph(
          narrowed,
          updateValuesOf(narrowed, { title: 'Dark theme', priority: 2 }),
          'count',
        ),
      ),
    ).toMatchInlineSnapshot(`
      "n1 Update tasks set title = 'Dark theme' where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode'))
      n2 Update features set priority = 2 <- FilterData n1 (id->id)
      result: n1"
    `);
  });

  it('after distinct, which cannot carry a lock, finds the rows again with the filter and locks them', () => {
    const features = createCollectionFor('Task' as never, contract)
      .collection.variant('feature' as never)
      .where({ title: 'Dark mode' } as never)
      .orderBy(((task: { id: { asc(): unknown } }) => task.id.asc()) as never)
      .distinct('title' as never);
    const narrowed = { context, state: features.state, modelName: 'Task', namespaceId: 'public' };
    expect(asRun(updateFirstGraph(narrowed, { priority: 2 }))).toMatchInlineSnapshot(`
      "n1 Find tasks where __prisma_distinct_rn = 1 order by id asc limit 1
      n2 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) for update <- FilterData n1 (id->id)
      n3 Update features set priority = 2 <- FilterData n2 (id->id)
      n4 Find tasks <- FilterData n2 (id->id)
      result: n4"
    `);
  });

  it('updates the base table and the variant table by the keys it found, then reads the rows back', () => {
    const features = createCollectionFor('Task' as never, contract)
      .collection.variant('feature' as never)
      .where({ title: 'Dark mode' } as never);
    const narrowed = { context, state: features.state, modelName: 'Task', namespaceId: 'public' };
    const set = updateValuesOf(narrowed, { title: 'Dark theme', priority: 2 });
    expect({
      rows: asRun(updateAllGraph(narrowed, set, 'rows')),
      count: asRun(updateAllGraph(narrowed, set, 'count')),
      variantOnly: asRun(
        updateAllGraph(narrowed, updateValuesOf(narrowed, { priority: 2 }), 'count'),
      ),
    }).toMatchInlineSnapshot(`
      {
        "count": "n1 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) for update
      n2 Update tasks set title = 'Dark theme' where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) <- FilterData n1 (id->id)
      n3 Update features set priority = 2 <- FilterData n2 (id->id)
      result: n2",
        "rows": "n1 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) for update
      n2 Update tasks set title = 'Dark theme' where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) <- FilterData n1 (id->id)
      n3 Update features set priority = 2 <- FilterData n2 (id->id)
      n4 Find tasks <- FilterData n2 (id->id)
      result: n4",
        "variantOnly": "n1 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.title = 'Dark mode')) for update
      n2 Update features set priority = 2 <- FilterData n1 (id->id)
      result: n2",
      }
    `);
  });
});
