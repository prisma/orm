import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { ParamRef } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { Collection } from '../../src/collection';
import { parseMutationInput } from '../../src/relation-mutations';
import { createGraph, updateFirstGraph } from '../../src/statement-graph/collection-graphs';
import type { Graph } from '../../src/statement-graph/graph';
import { Insert } from '../../src/statement-graph/insert';
import type { Contract as PolyContract } from '../fixtures/polymorphism/generated/contract';
import polyContractJson from '../fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import { buildTestContextFromContract, createMockRuntime } from '../helpers';
import { printGraph } from './print-graph';
import { visibleNodes } from './statements';

interface FilteredMutator {
  where(filter: unknown): FilteredMutator;
  updateAll(data: object): unknown;
  deleteAll(): unknown;
  updateFirst(data: object): unknown;
  deleteFirst(): unknown;
}

interface VariantMutator {
  variant(value: string): FilteredMutator & {
    create(data: object | readonly object[]): unknown;
    connect(criteria: object | readonly object[]): unknown;
    disconnect(criteria?: readonly object[]): unknown;
  };
}

interface FieldComparison {
  eq(value: unknown): unknown;
  gt(value: unknown): unknown;
}

interface FieldAccessor {
  readonly severity: FieldComparison;
  readonly priority: FieldComparison;
}

const serializer = new PostgresContractSerializer();

type TestContext = ExecutionContext<Contract<SqlStorage>>;

const polyContract = serializer.deserializeContract<PolyContract>(polyContractJson);
const context = buildTestContextFromContract(polyContract);
const contextWithoutReturning = {
  ...context,
  contract: {
    ...polyContract,
    requiredCapabilities: polyContract.requiredCapabilities.filter((key) => key !== 'db.returning'),
  },
};

function relatedCollection(ctx: TestContext = context) {
  const runtime = createMockRuntime();
  return (relation: { readonly to: string; readonly toNamespace: string }) =>
    new Collection({ runtime, context: ctx }, relation.to, { namespaceId: relation.toNamespace });
}

function parsed(modelName: string, data: Record<string, unknown>, ctx: TestContext = context) {
  return parseMutationInput(
    ctx.contract,
    'public',
    modelName,
    data as never,
    relatedCollection(ctx),
  );
}

function targetOf(modelName: string) {
  const collection = new Collection({ runtime: createMockRuntime(), context }, modelName, {
    namespaceId: 'public',
  });
  return { context, state: collection.where({ id: 1 }).state, modelName, namespaceId: 'public' };
}

function createOf(
  modelName: string,
  data: Record<string, unknown>,
  ctx: TestContext = context,
): Graph {
  const collection = new Collection({ runtime: createMockRuntime(), context: ctx }, modelName, {
    namespaceId: 'public',
  });
  return createGraph(
    { context: ctx, state: collection.state, modelName, namespaceId: 'public' },
    parsed(modelName, data, ctx),
  );
}

function updateOf(modelName: string, data: Record<string, unknown>): Graph {
  return updateFirstGraph(targetOf(modelName), {}, parsed(modelName, data).relationMutations);
}

function insertedRows(graph: Graph, table: string): Record<string, unknown>[] {
  return visibleNodes(graph).flatMap(([, node]) =>
    node instanceof Insert
      ? node.asts
          .filter((ast) => ast.table.name === table)
          .flatMap((ast) =>
            ast.rows.map((row) =>
              Object.fromEntries(
                Object.entries(row).map(([column, value]) => [
                  column,
                  value instanceof ParamRef ? value.value : value.kind,
                ]),
              ),
            ),
          )
      : [],
  );
}

const crash = { title: 'Crash', severity: 'high' };
const hang = { title: 'Hang', severity: 'low' };
const crashRow = { title: 'Crash', type: 'bug', severity: 'high' };
const hangRow = { title: 'Hang', type: 'bug', severity: 'low' };

describe('a nested create of a variant stored in the base table', () => {
  describe('on a relation the child holds the key for', () => {
    it('inserts the rows in one Insert with the discriminator and the key of the parent in create()', () => {
      const graph = createOf('Project', {
        id: 1,
        name: 'Launch',
        tasks: (tasks: VariantMutator) => tasks.variant('bug').create([crash, hang]),
      });

      expect(printGraph(graph)).toBe(
        [
          'n1 Insert projects_tbl',
          'n2 Insert tasks 2 rows <- PayloadData n1 (id->project_id)',
          'result: n1',
        ].join('\n'),
      );
      expect(insertedRows(graph, 'tasks')).toEqual([crashRow, hangRow]);
    });
  });
});

interface CommentMutator {
  create(data: object): unknown;
}

interface ConnectMutator {
  connect(criteria: object): unknown;
}

function thrownBy(run: () => unknown): { code?: unknown; message?: unknown; meta?: unknown } {
  try {
    run();
  } catch (error) {
    return error as { code?: unknown; message?: unknown; meta?: unknown };
  }
  throw new Error('expected the call to throw');
}

function topLevelBugCreate(data: Record<string, unknown>): Graph {
  const bugs = new Collection({ runtime: createMockRuntime(), context }, 'Task', {
    namespaceId: 'public',
  }).variant('bug');
  return createGraph(
    { context, state: bugs.state, modelName: 'Task', namespaceId: 'public' },
    parsed('Task', data),
  );
}

describe('a nested create of a variant stored in the base table with a relation callback in its row', () => {
  it('inserts each row with the discriminator in its own Insert in updateFirst()', () => {
    const graph = updateOf('Project', {
      tasks: (tasks: VariantMutator) =>
        tasks.variant('bug').create([
          {
            ...crash,
            comments: (comments: CommentMutator) => comments.create({ body: 'Seen it' }),
          },
          hang,
        ]),
    });

    expect(printGraph(graph)).toBe(
      [
        'n1 Find projects_tbl where id = 1',
        'n2 Insert tasks <- PayloadData n1 (id->project_id)',
        'n3 Insert task_comments <- PayloadData n2 (id->task_id)',
        'n4 Insert tasks <- PayloadData n1 (id->project_id)',
        'result: n1',
      ].join('\n'),
    );
    expect(insertedRows(graph, 'tasks')).toEqual([crashRow, hangRow]);
  });

  it('refuses a callback on a relation of the variant with the error of the top-level variant create', () => {
    const assignee = { assignee: (person: CommentMutator) => person.create({ name: 'Ada' }) };
    const topLevel = thrownBy(() => topLevelBugCreate({ ...crash, ...assignee }));
    const nested = thrownBy(() =>
      createOf('Project', {
        id: 1,
        name: 'Launch',
        tasks: (tasks: VariantMutator) => tasks.variant('bug').create({ ...crash, ...assignee }),
      }),
    );

    expect(topLevel).toMatchObject({ code: 'ORM.FIELD_UNKNOWN' });
    expect(nested).toMatchObject({
      code: topLevel.code,
      message: topLevel.message,
      meta: topLevel.meta,
    });
  });
});

const darkMode = { title: 'Dark mode', priority: 1 };
const exportPdf = { title: 'Export to PDF', priority: 3 };

describe('a nested create of a variant stored in its own table', () => {
  describe('on a relation the child holds the key for', () => {
    it('inserts the base row with the key of the parent, then the variant row with its key, per row in create()', () => {
      const graph = createOf('Project', {
        id: 1,
        name: 'Launch',
        tasks: (tasks: VariantMutator) => tasks.variant('feature').create([darkMode, exportPdf]),
      });

      expect(printGraph(graph)).toBe(
        [
          'n1 Insert projects_tbl',
          'n2 Insert tasks <- PayloadData n1 (id->project_id)',
          'n3 Insert features <- PayloadData n2 (id->id)',
          'n4 Insert tasks <- PayloadData n1 (id->project_id)',
          'n5 Insert features <- PayloadData n4 (id->id)',
          'result: n1',
        ].join('\n'),
      );
      expect(insertedRows(graph, 'tasks')).toEqual([
        { title: 'Dark mode', type: 'feature' },
        { title: 'Export to PDF', type: 'feature' },
      ]);
      expect(insertedRows(graph, 'features')).toEqual([{ priority: 1 }, { priority: 3 }]);
    });

    it('inserts the base row with the key of the parent on a to-one relation', () => {
      const graph = updateOf('Person', {
        pinnedTask: (task: VariantMutator) => task.variant('feature').create(darkMode),
      });

      expect(printGraph(graph)).toBe(
        [
          'n1 Find people where id = 1',
          'n2 Insert tasks <- PayloadData n1 (id->pinned_by_id)',
          'n3 Insert features <- PayloadData n2 (id->id)',
          'result: n1',
        ].join('\n'),
      );
    });
  });

  describe('on a relation the parent holds the key for', () => {
    it('inserts the base and variant rows first and copies the base key into the parent in create()', () => {
      const graph = createOf('TaskComment', {
        body: 'Seen it',
        task: (task: VariantMutator) => task.variant('feature').create(darkMode),
      });

      expect(printGraph(graph)).toBe(
        [
          'n1 Insert tasks',
          'n2 Insert features <- PayloadData n1 (id->id)',
          'n3 Insert task_comments <- PayloadData n1 (id->task_id)',
          'result: n3',
        ].join('\n'),
      );
    });
  });

  describe('on a relation through a junction', () => {
    it('inserts the base and variant rows and links the base key, per row in create()', () => {
      const graph = createOf('Label', {
        name: 'ui',
        tasks: (tasks: VariantMutator) => tasks.variant('feature').create([darkMode, exportPdf]),
      });

      expect(printGraph(graph)).toBe(
        [
          'n1 Insert labels',
          'n2 Insert tasks',
          'n3 Insert features <- PayloadData n2 (id->id)',
          'n4 Insert task_labels <- PayloadData n1 (id->label_id), PayloadData n2 (id->task_id)',
          'n5 Insert tasks',
          'n6 Insert features <- PayloadData n5 (id->id)',
          'n7 Insert task_labels <- PayloadData n1 (id->label_id), PayloadData n5 (id->task_id)',
          'result: n1',
        ].join('\n'),
      );
    });

    it('inserts the base and variant rows and links the base key in updateFirst()', () => {
      const graph = updateOf('Label', {
        tasks: (tasks: VariantMutator) => tasks.variant('feature').create(darkMode),
      });

      expect(printGraph(graph)).toBe(
        [
          'n1 Find labels where id = 1',
          'n2 Insert tasks <- Requires n1',
          'n3 Insert features <- PayloadData n2 (id->id)',
          'n4 Insert task_labels <- PayloadData n1 (id->label_id), PayloadData n2 (id->task_id)',
          'result: n1',
        ].join('\n'),
      );
    });
  });

  function topLevelFeatureCreate(row: Record<string, unknown>): Graph {
    const features = new Collection({ runtime: createMockRuntime(), context }, 'Task', {
      namespaceId: 'public',
    }).variant('feature');
    return createGraph(
      { context, state: features.state, modelName: 'Task', namespaceId: 'public' },
      parsed('Task', row),
    );
  }

  function nestedFeatureCreate(row: Record<string, unknown>): Graph {
    return createOf('Project', {
      id: 1,
      name: 'Launch',
      tasks: (tasks: VariantMutator) => tasks.variant('feature').create(row),
    });
  }

  describe('with a relation callback in its row', () => {
    it('writes the related rows of a relation the related rows hold the key for after the base row', () => {
      const row = {
        ...darkMode,
        comments: (comments: CommentMutator) => comments.create({ body: 'Seen it' }),
      };

      expect({
        topLevel: printGraph(topLevelFeatureCreate(row)),
        nested: printGraph(nestedFeatureCreate(row)),
      }).toEqual({
        topLevel: [
          'n1 Insert tasks',
          'n2 Insert features <- PayloadData n1 (id->id)',
          'n3 Insert task_comments <- PayloadData n1 (id->task_id)',
          'n4 FindByKeys tasks by (id) for create <- Rows n1',
          'result: n4',
        ].join('\n'),
        nested: [
          'n1 Insert projects_tbl',
          'n2 Insert tasks <- PayloadData n1 (id->project_id)',
          'n3 Insert features <- PayloadData n2 (id->id)',
          'n4 Insert task_comments <- PayloadData n2 (id->task_id)',
          'result: n1',
        ].join('\n'),
      });
    });

    it('copies the key of a relation the row holds the key for into the base row', () => {
      const row = {
        ...darkMode,
        project: (project: ConnectMutator) => project.connect({ id: 7 }),
      };
      const graph = topLevelFeatureCreate(row);

      expect(printGraph(graph)).toBe(
        [
          'n1 Find projects_tbl where id = 7 limit 1',
          'n2 Assert <- Rows n1',
          'n3 Insert tasks <- PayloadData n1 (id->project_id)',
          'n4 Insert features <- PayloadData n3 (id->id)',
          'n5 FindByKeys tasks by (id) for create <- Rows n3',
          'result: n5',
        ].join('\n'),
      );
      expect({
        tasks: insertedRows(graph, 'tasks'),
        features: insertedRows(graph, 'features'),
      }).toEqual({
        tasks: [{ title: 'Dark mode', type: 'feature' }],
        features: [{ priority: 1 }],
      });
    });

    it('refuses an operation only updateFirst() takes', () => {
      const row = {
        ...darkMode,
        comments: (comments: FilteredMutator) => comments.deleteAll(),
      };
      const topLevel = thrownBy(() => topLevelFeatureCreate(row));

      expect(topLevel).toMatchObject({
        code: 'ORM.OPERATION_UNSUPPORTED',
        message: 'deleteAll() is only supported in updateFirst() nested mutations',
      });
      expect(thrownBy(() => nestedFeatureCreate(row))).toMatchObject({
        code: topLevel.code,
        message: topLevel.message,
        meta: topLevel.meta,
      });
    });
  });

  it('refuses a relation callback that returns no operation with the error of the top-level variant create', () => {
    const row = { ...darkMode, comments: () => 'not an operation' };
    const topLevel = thrownBy(() => topLevelFeatureCreate(row));

    expect(topLevel).toMatchObject({ code: 'ORM.ARGUMENT_INVALID' });
    expect(thrownBy(() => nestedFeatureCreate(row))).toMatchObject({
      code: topLevel.code,
      message: topLevel.message,
      meta: topLevel.meta,
    });
  });

  it('is refused on a contract without returning as create() on the variant refuses it', () => {
    expect(
      thrownBy(() =>
        createOf(
          'Project',
          {
            id: 1,
            name: 'Launch',
            tasks: (tasks: VariantMutator) => tasks.variant('feature').create(darkMode),
          },
          contextWithoutReturning,
        ),
      ),
    ).toMatchObject({
      code: 'ORM.CAPABILITY_MISSING',
      message:
        "`create()` is unavailable: your contract declares no dependency on `db.returning`. To enable it, add `db.returning` to your contract's required capabilities.",
      meta: { capability: 'returning', action: 'create()' },
    });
  });
});

describe('the base mutator on a polymorphic target with a variant stored in its own table', () => {
  interface Mutator {
    connect(criteria: object): unknown;
    disconnect(criteria?: readonly object[]): unknown;
  }

  it('finds the row to connect on a relation the parent holds the key for', () => {
    expect(
      printGraph(updateOf('TaskComment', { task: (task: Mutator) => task.connect({ id: 2 }) })),
    ).toBe(
      [
        'n1 Find task_comments where id = 1',
        'n2 Find tasks where id = 2 limit 1 <- Requires n1',
        'n3 Assert <- Rows n2, Requires n1',
        'n4 Update task_comments set nothing where id = 1 <- PayloadData n2 (id->task_id)',
        'result: n4',
      ].join('\n'),
    );
  });

  it('finds the rows to connect and to disconnect on a relation through a junction', () => {
    expect(
      printGraph(
        updateOf('Label', {
          tasks: (tasks: Mutator) => [tasks.connect({ id: 2 }), tasks.disconnect([{ id: 3 }])],
        }),
      ),
    ).toBe(
      [
        'n1 Find labels where id = 1',
        'n2 Find tasks where id = 2 limit 1 <- Requires n1',
        'n3 Assert <- Rows n2, Requires n1',
        'n4 Insert task_labels on conflict (task_id, label_id) do nothing <- PayloadData n1 (id->label_id), PayloadData n2 (id->task_id)',
        'n5 Find tasks where id = 3 limit 1 <- Requires n1',
        'n6 Assert <- Rows n5, Requires n1',
        'n7 Delete task_labels <- FilterData n1 (id->label_id), FilterData n5 (id->task_id)',
        'result: n1',
      ].join('\n'),
    );
  });
});

const featureTwo =
  "exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.id = 2))";

describe('connect and disconnect on a variant stored in the base table', () => {
  it('adds the discriminator to the Update that links a row on a relation the child holds the key for', () => {
    expect(
      printGraph(
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => tasks.variant('bug').connect({ id: 2 }),
        }),
      ),
    ).toBe(
      [
        'n1 Find projects_tbl where id = 1',
        "n2 Update tasks set nothing where type = 'bug' and id = 2 <- PayloadData n1 (id->project_id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it('unlinks only rows of the variant on disconnect without criteria', () => {
    expect(
      printGraph(
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => tasks.variant('bug').disconnect(),
        }),
      ),
    ).toBe(
      [
        'n1 Find projects_tbl where id = 1',
        "n2 Update tasks set project_id = null where type = 'bug' <- FilterData n1 (id->project_id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it('adds the discriminator to the Find of the row to connect on a relation the parent holds the key for', () => {
    expect(
      printGraph(
        updateOf('TaskComment', {
          task: (task: VariantMutator) => task.variant('bug').connect({ id: 2 }),
        }),
      ),
    ).toBe(
      [
        'n1 Find task_comments where id = 1',
        "n2 Find tasks where type = 'bug' and id = 2 limit 1 <- Requires n1",
        'n3 Assert <- Rows n2, Requires n1',
        'n4 Update task_comments set nothing where id = 1 <- PayloadData n2 (id->task_id)',
        'result: n4',
      ].join('\n'),
    );
  });

  it('adds the discriminator to the Find of the row to connect through a junction', () => {
    expect(
      printGraph(
        updateOf('Label', {
          tasks: (tasks: VariantMutator) => tasks.variant('bug').connect({ id: 2 }),
        }),
      ),
    ).toBe(
      [
        'n1 Find labels where id = 1',
        "n2 Find tasks where type = 'bug' and id = 2 limit 1 <- Requires n1",
        'n3 Assert <- Rows n2, Requires n1',
        'n4 Insert task_labels on conflict (task_id, label_id) do nothing <- PayloadData n1 (id->label_id), PayloadData n2 (id->task_id)',
        'result: n1',
      ].join('\n'),
    );
  });
});

describe('connect and disconnect on a variant stored in its own table', () => {
  it('adds the variant condition to the Update that links a row in create()', () => {
    expect(
      printGraph(
        createOf('Project', {
          id: 1,
          name: 'Launch',
          tasks: (tasks: VariantMutator) => tasks.variant('feature').connect([{ id: 2 }]),
        }),
      ),
    ).toBe(
      [
        'n1 Insert projects_tbl',
        `n2 Update tasks set nothing where ${featureTwo} <- PayloadData n1 (id->project_id)`,
        'result: n1',
      ].join('\n'),
    );
  });

  it('adds the variant condition to the Update that unlinks a row on 1:N and 1:1', () => {
    expect(
      printGraph(
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => tasks.variant('feature').disconnect([{ id: 2 }]),
        }),
      ),
    ).toBe(
      [
        'n1 Find projects_tbl where id = 1',
        `n2 Update tasks set project_id = null where ${featureTwo} <- FilterData n1 (id->project_id)`,
        'result: n1',
      ].join('\n'),
    );
    expect(
      printGraph(
        updateOf('Person', {
          pinnedTask: (task: VariantMutator) => task.variant('feature').disconnect(),
        }),
      ),
    ).toBe(
      [
        'n1 Find people where id = 1',
        "n2 Update tasks set pinned_by_id = null where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature')) <- FilterData n1 (id->pinned_by_id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it('adds the variant condition to the Find of the row to connect on a relation the parent holds the key for', () => {
    expect(
      printGraph(
        updateOf('TaskComment', {
          task: (task: VariantMutator) => task.variant('feature').connect({ id: 2 }),
        }),
      ),
    ).toBe(
      [
        'n1 Find task_comments where id = 1',
        `n2 Find tasks where ${featureTwo} limit 1 <- Requires n1`,
        'n3 Assert <- Rows n2, Requires n1',
        'n4 Update task_comments set nothing where id = 1 <- PayloadData n2 (id->task_id)',
        'result: n4',
      ].join('\n'),
    );
  });

  it('adds the variant condition to the Find of the row to unlink through a junction', () => {
    expect(
      printGraph(
        updateOf('Label', {
          tasks: (tasks: VariantMutator) => tasks.variant('feature').disconnect([{ id: 2 }]),
        }),
      ),
    ).toBe(
      [
        'n1 Find labels where id = 1',
        `n2 Find tasks where ${featureTwo} limit 1 <- Requires n1`,
        'n3 Assert <- Rows n2, Requires n1',
        'n4 Delete task_labels <- FilterData n1 (id->label_id), FilterData n2 (id->task_id)',
        'result: n1',
      ].join('\n'),
    );
  });
});

describe('disconnect on a variant', () => {
  it('adds no Update for an explicit empty list of criteria', () => {
    expect(
      [
        updateOf('TaskComment', {
          task: (task: VariantMutator) => task.variant('bug').disconnect([]),
        }),
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => tasks.variant('bug').disconnect([]),
        }),
      ].map((graph) => printGraph(graph)),
    ).toEqual([
      ['n1 Find task_comments where id = 1', 'result: n1'].join('\n'),
      ['n1 Find projects_tbl where id = 1', 'result: n1'].join('\n'),
    ]);
  });

  it('unlinks the parent only when the linked row is of the variant, on a variant stored in the base table', () => {
    expect(
      printGraph(
        updateOf('TaskComment', {
          task: (task: VariantMutator) => task.variant('bug').disconnect(),
        }),
      ),
    ).toBe(
      [
        'n1 Find task_comments where id = 1',
        "n2 Update task_comments set task_id = null where task_id in (select id from tasks where type = 'bug') <- FilterData n1 (id->id)",
        'n3 Find task_comments <- FilterData n1 (id->id)',
        'result: n3',
      ].join('\n'),
    );
  });

  it('unlinks the parent only when the linked row is of the variant and matches the criteria, on a variant stored in its own table', () => {
    expect(
      printGraph(
        updateOf('TaskComment', {
          task: (task: VariantMutator) => task.variant('feature').disconnect([{ id: 2 }]),
        }),
      ),
    ).toBe(
      [
        'n1 Find task_comments where id = 1',
        `n2 Update task_comments set task_id = null where task_id in (select id from tasks where ${featureTwo}) <- FilterData n1 (id->id)`,
        'n3 Find task_comments <- FilterData n1 (id->id)',
        'result: n3',
      ].join('\n'),
    );
  });

  it('is refused on a relation the child holds the key for when that key is required', () => {
    const json = structuredClone(polyContractJson);
    json.storage.namespaces.public.entries.table.tasks.columns.project_id.nullable = false;
    json.domain.namespaces.public.models.Task.fields.projectId.nullable = false;
    json.domain.namespaces.public.models.Task.relations.project.nullable = false;
    const required = buildTestContextFromContract(
      serializer.deserializeContract<PolyContract>(json),
    );
    const projects = new Collection(
      { runtime: createMockRuntime(), context: required },
      'Project',
      {
        namespaceId: 'public',
      },
    );

    expect(
      thrownBy(() =>
        updateFirstGraph(
          {
            context: required,
            state: projects.where({ id: 1 }).state,
            modelName: 'Project',
            namespaceId: 'public',
          },
          {},
          parsed(
            'Project',
            { tasks: (tasks: VariantMutator) => tasks.variant('bug').disconnect() },
            required,
          ).relationMutations,
        ),
      ),
    ).toMatchObject({
      code: 'ORM.OPERATION_UNSUPPORTED',
      message:
        'disconnect() nested mutation for relation "tasks" cannot set "projectId" of model "Task" to null, because the foreign key is required',
      meta: {
        kind: 'disconnect',
        relation: 'tasks',
        reason: 'required-foreign-key',
        model: 'Task',
        fields: ['projectId'],
      },
    });
  });
});

const featureExists = (condition: string) =>
  `exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature'${condition}))`;

describe('updateFirst and deleteFirst on a variant', () => {
  it('find the first row of the variant the filter matches among the children of the parent', () => {
    expect(
      printGraph(
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => [
            tasks.variant('bug').where({ title: 'Crash' }).updateFirst({ title: 'Seen' }),
            tasks.variant('feature').where({ title: 'Search' }).deleteFirst(),
          ],
        }),
      ),
    ).toBe(
      [
        'n1 Find projects_tbl where id = 1',
        "n2 Find tasks where type = 'bug' and title = 'Crash' limit 1 <- FilterData n1 (id->project_id)",
        "n3 Update tasks set title = 'Seen' where type = 'bug' and title = 'Crash' <- FilterData n2 (id->id), FilterData n1 (id->project_id)",
        "n4 Find tasks where type = 'feature' and title = 'Search' limit 1 <- FilterData n1 (id->project_id)",
        `n5 Delete tasks where ${featureExists(" and tasks.title = 'Search'")} <- FilterData n4 (id->id), FilterData n1 (id->project_id)`,
        'result: n1',
      ].join('\n'),
    );
  });

  it('updateFirst the linked row of a relation the parent holds the key for only when it is of the variant', () => {
    expect(
      printGraph(
        updateOf('TaskComment', {
          task: (task: VariantMutator) => task.variant('bug').updateFirst({ title: 'Seen' }),
        }),
      ),
    ).toBe(
      [
        'n1 Find task_comments where id = 1',
        "n2 Find tasks where type = 'bug' limit 1 <- JunctionFilterData n1 (id->id; task_comments task_id->id)",
        "n3 Update tasks set title = 'Seen' where type = 'bug' <- FilterData n2 (id->id), JunctionFilterData n1 (id->id; task_comments task_id->id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it('deleteFirst the linked row of a relation the parent holds the key for only when it is of the variant', () => {
    expect(
      printGraph(
        updateOf('TaskComment', {
          task: (task: VariantMutator) => task.variant('feature').deleteFirst(),
        }),
      ),
    ).toBe(
      [
        'n1 Find task_comments where id = 1',
        "n2 Find tasks where type = 'feature' limit 1 <- JunctionFilterData n1 (id->id; task_comments task_id->id)",
        'n3 Update task_comments set task_id = null <- FilterData n1 (id->id), FilterData n2 (id->task_id)',
        'n4 Delete tasks <- FilterData n2 (id->id)',
        'n5 Find task_comments <- FilterData n1 (id->id)',
        'result: n5',
      ].join('\n'),
    );
  });

  it('refuses updateFirst() without where() on a to-many relation', () => {
    expect(
      thrownBy(() =>
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => tasks.variant('bug').updateFirst({ title: 'Seen' }),
        }),
      ),
    ).toMatchObject({
      code: 'ORM.WHERE_MISSING',
      message: 'Cannot updateFirst Task through the relation tasks: it has no filter',
      why: 'tasks holds many rows, and updateFirst changes one of them. A nested write has no order, so only a condition can choose which; without one, it would change an arbitrary row. A variant names a kind of row, and does not count as a condition.',
      meta: { model: 'Task', method: 'updateFirst', relation: 'tasks' },
    });
  });
});

describe('updateAll and deleteAll on a variant', () => {
  it.each([
    [
      'updateAll',
      (tasks: VariantMutator) => tasks.variant('bug').where({}).updateAll({ title: 'Seen' }),
    ],
    ['deleteAll', (tasks: VariantMutator) => tasks.variant('bug').where({}).deleteAll()],
  ] as const)('refuses %s after variant() and a where with no conditions', (method, write) => {
    expect(thrownBy(() => updateOf('Project', { tasks: write }))).toMatchObject({
      code: 'ORM.WHERE_MISSING',
      message: `Cannot ${method} Task through the relation tasks: its where has no conditions`,
      fix: 'Add a condition to the where. To change every related row, remove the where.',
      meta: { model: 'Task', method, relation: 'tasks' },
    });
  });

  it('add the discriminator and filter by fields of a variant stored in the base table on 1:N', () => {
    expect(
      printGraph(
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => [
            tasks.variant('bug').where({ title: 'Crash' }).updateAll({ title: 'Seen' }),
            tasks
              .variant('bug')
              .where((bug: FieldAccessor) => bug.severity.eq('high'))
              .deleteAll(),
          ],
        }),
      ),
    ).toBe(
      [
        'n1 Find projects_tbl where id = 1',
        "n2 Update tasks set title = 'Seen' where type = 'bug' and title = 'Crash' <- FilterData n1 (id->project_id)",
        "n3 Delete tasks where type = 'bug' and severity = 'high' <- FilterData n1 (id->project_id)",
        'result: n1',
      ].join('\n'),
    );
  });

  it('add the variant condition and filter by fields of a variant stored in its own table on 1:N', () => {
    expect(
      printGraph(
        updateOf('Project', {
          tasks: (tasks: VariantMutator) => [
            tasks
              .variant('feature')
              .where((feature: FieldAccessor) => feature.priority.gt(2))
              .updateAll({ title: 'Seen' }),
            tasks.variant('feature').deleteAll(),
          ],
        }),
      ),
    ).toBe(
      [
        'n1 Find projects_tbl where id = 1',
        `n2 Update tasks set title = 'Seen' where ${featureExists(' and features.priority > 2')} <- FilterData n1 (id->project_id)`,
        `n3 Delete tasks where ${featureExists('')} <- FilterData n1 (id->project_id)`,
        'result: n1',
      ].join('\n'),
    );
  });

  it('add the variant condition beside the junction on M:N, on both storage layouts', () => {
    expect(
      printGraph(
        updateOf('Label', {
          tasks: (tasks: VariantMutator) => [
            tasks.variant('bug').updateAll({ title: 'Seen' }),
            tasks
              .variant('feature')
              .where((feature: FieldAccessor) => feature.priority.eq(1))
              .deleteAll(),
          ],
        }),
      ),
    ).toBe(
      [
        'n1 Find labels where id = 1',
        "n2 Update tasks set title = 'Seen' where type = 'bug' <- JunctionFilterData n1 (id->label_id; task_labels task_id->id)",
        `n3 Delete tasks where ${featureExists(' and features.priority = 1')} <- JunctionFilterData n1 (id->label_id; task_labels task_id->id)`,
        'result: n1',
      ].join('\n'),
    );
  });

  it('refuse a field of the variant in updateAll data with the error of the variant collection', () => {
    const topLevel = thrownBy(() =>
      new Collection({ runtime: createMockRuntime(), context }, 'Task', { namespaceId: 'public' })
        .variant('bug')
        .where({ title: 'Crash' })
        .updateAll({ severity: 'low' } as never),
    );
    const nested = thrownBy(() =>
      updateOf('Project', {
        tasks: (tasks: VariantMutator) => tasks.variant('bug').updateAll({ severity: 'low' }),
      }),
    );

    expect(topLevel).toMatchObject({ code: 'ORM.FIELD_UNKNOWN' });
    expect(nested).toMatchObject({
      code: topLevel.code,
      message: topLevel.message,
      meta: topLevel.meta,
    });
  });
});

describe('the discriminator in update data', () => {
  const refusal = { code: 'ORM.FIELD_IMMUTABLE', meta: { model: 'Task', field: 'type' } };

  it('is refused by every top-level update before any statement runs', async () => {
    const runtime = createMockRuntime();
    const tasks = new Collection({ runtime, context }, 'Task', { namespaceId: 'public' });
    const calls: (() => unknown)[] = [
      () => tasks.where({ id: 1 }).updateFirst({ type: 'bug' } as never),
      () => tasks.where({ id: 1 }).updateAll({ type: 'bug' } as never),
      () =>
        tasks
          .variant('feature')
          .where({ id: 1 })
          .updateAll({ type: 'bug' } as never),
      () =>
        tasks
          .variant('bug')
          .where({ id: 1 })
          .updateAll({ type: 'feature' } as never),
      () => tasks.where({ id: 1 }).updateAndCount({ type: 'bug' } as never),
      () =>
        tasks.variant('bug').upsert({
          create: { id: 1, title: 'Crash', projectId: 1, severity: 'high' } as never,
          update: { type: 'feature' } as never,
          conflictOn: ['id'] as never,
        }),
    ];

    const errors = await Promise.all(
      calls.map((call) =>
        Promise.resolve()
          .then(call)
          .then(
            () => undefined,
            (error: unknown) => error,
          ),
      ),
    );

    expect(errors).toMatchObject(calls.map(() => refusal));
    expect(runtime.executions).toEqual([]);
  });

  it('is refused in nested updateAll and updateFirst data, with and without variant()', () => {
    const errors = [
      (tasks: VariantMutator & FilteredMutator) => tasks.updateAll({ type: 'bug' }),
      (tasks: VariantMutator & FilteredMutator) =>
        tasks.where({ title: 'Crash' }).updateAll({ type: 'bug' }),
      (tasks: VariantMutator) => tasks.variant('feature').updateAll({ type: 'bug' }),
      (tasks: VariantMutator) =>
        tasks.variant('bug').where({ title: 'Crash' }).updateAll({ type: 'feature' }),
      (tasks: VariantMutator) =>
        tasks.variant('bug').where({ title: 'Crash' }).updateFirst({ type: 'feature' }),
    ].map((tasks) => thrownBy(() => updateOf('Project', { tasks })));

    expect(errors).toMatchObject(errors.map(() => refusal));
  });
});
