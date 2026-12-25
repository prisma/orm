import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { describe, expect, it, vi } from 'vitest';
import { Collection } from '../../src/collection';
import { all } from '../../src/filters';
import type { CollectionState } from '../../src/types';
import { withoutCapabilityKeys } from '../collection-fixtures';
import polymorphicJson from '../fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import defaultsJson from '../fixtures/polymorphism-update-defaults/generated/contract.json' with {
  type: 'json',
};
import {
  buildTestContextFromContract,
  createMockRuntime,
  deserializeTestContract,
  getTestContract,
  type TestContract,
} from '../helpers';

const route = vi.hoisted(() => ({ full: false, skipped: 0 }));

vi.mock('../../src/statement-graph/skipped-steps', async (importOriginal) => {
  const steps = await importOriginal<typeof import('../../src/statement-graph/skipped-steps')>();
  const unlessFull = <Args extends unknown[], Skip>(decide: (...args: Args) => Skip) => {
    return (...args: Args) => {
      const skip = route.full ? undefined : decide(...args);
      if (skip) route.skipped++;
      return skip;
    };
  };
  return {
    writeReadBackBy: unlessFull(steps.writeReadBackBy),
    skipsLookupOfUpdateAll: unlessFull(steps.skipsLookupOfUpdateAll),
    skipsLookupOfUpdateFirst: unlessFull(steps.skipsLookupOfUpdateFirst),
  };
});

type Data = Record<string, unknown>;
type Fields = Record<
  string,
  { eq(value: unknown): unknown; neq(value: unknown): unknown; asc(): unknown }
>;

/** A collection with the methods the cases below call by name on any model. */
interface Chain {
  readonly state: CollectionState;
  where(filter: unknown): Chain;
  variant(value: string): Chain;
  select(...fields: string[]): Chain;
  include(relation: string): Chain;
  orderBy(by: (fields: Fields) => unknown): Chain;
  cursor(values: Data): Chain;
  distinct(field: string): Chain;
  distinctOn(field: string): Chain;
  limit(count: number): Chain;
  offset(count: number): Chain;
  forUpdate(): Chain;
  create(data: Data): Promise<unknown>;
  createAll(rows: readonly Data[], options?: Data): PromiseLike<unknown>;
  updateFirst(data: unknown): Promise<unknown>;
  updateAll(data: unknown): PromiseLike<unknown>;
  upsert(input: Data): Promise<unknown>;
}

interface Subject {
  readonly model: string;
  readonly contract: TestContract;
  readonly variant?: string;
  readonly variants: readonly string[];
  readonly row: Data;
  /** Each names one row by a unique key. */
  readonly keys: readonly Data[];
  readonly field: string;
  readonly relation?: string;
  readonly nested: readonly Data[];
}

const polymorphic = deserializeTestContract(polymorphicJson);
const withDefaults = deserializeTestContract(defaultsJson);
const task = { id: 1, title: 'A' };

const subjects: readonly Subject[] = [
  {
    model: 'User',
    contract: getTestContract(),
    variants: [],
    row: { id: 1, name: 'Ada', email: 'ada@example.com' },
    keys: [{ id: 1 }, { email: 'ada@example.com' }],
    field: 'name',
    relation: 'posts',
    nested: [
      { posts: (posts: Chain) => posts.create({ id: 10, title: 'Hello', views: 0 }) },
      { invitedUsers: (users: Chain) => users.create({ id: 2, name: 'Bob', email: 'b' }) },
    ],
  },
  {
    model: 'Project',
    contract: getTestContract(),
    variants: [],
    row: { id: 1, tenantId: 2, name: 'Apollo' },
    keys: [{ id: 1, tenantId: 2 }],
    field: 'name',
    nested: [],
  },
  {
    model: 'Tag',
    contract: getTestContract(),
    variants: [],
    row: { name: 'sql' },
    keys: [{ id: 'a' }, { name: 'sql' }],
    field: 'name',
    nested: [],
  },
  {
    model: 'User',
    contract: polymorphic,
    variant: 'admin',
    variants: ['admin', 'regular'],
    row: { id: 1, name: 'Ada', email: 'a', role: 'r', accountId: 3 },
    keys: [{ id: 1 }],
    field: 'name',
    relation: 'account',
    nested: [],
  },
  ...['bug', 'feature'].map(
    (variant): Subject => ({
      model: 'Task',
      contract: withDefaults,
      variant,
      variants: ['bug', 'feature'],
      row:
        variant === 'bug'
          ? { ...task, ownerId: 3, severity: 'high' }
          : { ...task, ownerId: 3, priority: 1, estimate: 2, label: 'l', assigneeId: 4 },
      keys: [{ id: 1 }],
      field: 'title',
      relation: 'comments',
      nested: [],
    }),
  ),
];

/** What a caller can do to each part of a collection's state. A new part does not compile until it has its cases. */
const statesOf = {
  tables: () => [],
  variantFilter: () => [],
  whereCalled: () => [(c) => c.where({})],
  whereAll: () => [(c) => c.where(all())],
  filters: ({ keys, field }) => [
    ...keys.map((key) => (c: Chain) => c.where(key)),
    ...keys.flatMap((key) =>
      Object.keys(key).map((name) => (c: Chain) => c.where({ [name]: null })),
    ),
    ...keys.map((key) => (c: Chain) => c.where(Object.fromEntries(Object.entries(key).slice(1)))),
    (c) => c.where({ [field]: 'before' }),
    (c) => c.where((fields: Fields) => fields[field]?.neq('before')),
  ],
  variantValue: ({ variants }) => variants.map((variant) => (c) => c.variant(variant)),
  selectedFields: ({ field }) => [(c) => c.select(field), (c) => c.select()],
  includes: ({ relation }) => (relation === undefined ? [] : [(c) => c.include(relation)]),
  orderBy: ({ field }) => [(c) => c.orderBy((fields) => fields[field]?.asc())],
  cursor: ({ field }) => [
    (c) => c.orderBy((fields) => fields[field]?.asc()).cursor({ [field]: 'A' }),
  ],
  distinct: ({ field }) => [(c) => c.distinct(field)],
  distinctOn: ({ field }) => [(c) => c.distinctOn(field)],
  limit: () => [(c) => c.limit(0), (c) => c.limit(1), (c) => c.limit(2)],
  offset: () => [(c) => c.offset(0), (c) => c.offset(1)],
  locking: () => [(c) => c.forUpdate()],
} satisfies Record<keyof CollectionState, (subject: Subject) => readonly ((c: Chain) => Chain)[]>;

const unchanged = (c: Chain) => c;

/** Each change to the state, on a collection with no condition and on ones that name a row, of the model and of each variant. */
function changesOf(subject: Subject): readonly ((c: Chain) => Chain)[] {
  const changes = Object.values(statesOf).flatMap((changesTo): readonly ((c: Chain) => Chain)[] =>
    changesTo(subject),
  );
  const conditions = [unchanged, ...subject.keys.map((key) => (c: Chain) => c.where(key))];
  const models = [unchanged, ...statesOf.variantValue(subject)];
  return models.flatMap((model) =>
    conditions.flatMap((condition) =>
      [unchanged, ...changes].map((change) => (c: Chain) => change(condition(model(c)))),
    ),
  );
}

type Call = (c: Chain) => PromiseLike<unknown>;

const operations: Record<string, (subject: Subject) => readonly Call[]> = {
  create: ({ row, nested, variant }) => {
    const through = (c: Chain) => (variant === undefined ? c : c.variant(variant));
    return [
      (c) => through(c).create(row),
      (c) => through(c).create({ ...row, noSuchField: 1 }),
      ...nested.map((related) => (c: Chain) => c.create({ ...row, ...related })),
    ];
  },
  createAll: ({ row, field, variant }) => {
    const through = (c: Chain) => (variant === undefined ? c : c.variant(variant));
    return [
      (c) => through(c).createAll([row]),
      (c) => through(c).createAll([row, { ...row, [field]: undefined }]),
      (c) => through(c).createAll([row], { onConflict: 'skip' }),
    ];
  },
  upsert: ({ row, field, variant }) => {
    const through = (c: Chain) => (variant === undefined ? c : c.variant(variant));
    return [
      (c) => through(c).upsert({ create: row, update: { [field]: 'after' } }),
      (c) => through(c).upsert({ create: row, update: {} }),
    ];
  },
  updateFirst: (subject) => updatesOf(subject).map((data) => (c) => c.updateFirst(data)),
  updateAll: (subject) => updatesOf(subject).map((data) => (c) => c.updateAll(data)),
};

function updatesOf({ row, keys, field, nested }: Subject): readonly unknown[] {
  return [
    { [field]: 'after' },
    row,
    ...keys,
    {},
    { [field]: undefined },
    { noSuchField: 1 },
    (fields: Data) => ({ [field]: fields[field] }),
    ...nested.flatMap((related) => [related, { ...related, [field]: 'after' }]),
  ];
}

function contextOf(contract: TestContract): ExecutionContext<TestContract> {
  const context = buildTestContextFromContract(contract);
  return {
    ...context,
    applyMutationDefaults: (options) =>
      context
        .applyMutationDefaults(options)
        .map((applied) => ({ ...applied, value: `default of ${applied.field}` })),
  };
}

function storedRow({ row }: Subject, columns: readonly string[]): Data {
  return Object.fromEntries(columns.map((column) => [column, row[column] ?? `stored ${column}`]));
}

async function outcomeOf(
  subject: Subject,
  context: ExecutionContext<TestContract>,
  change: (c: Chain) => Chain,
  call: Call,
  found: boolean,
) {
  const runtime = createMockRuntime();
  const { query } = runtime;
  const scope = Object.assign(runtime, {
    transaction: (run: (tx: unknown) => unknown) => run(scope),
    query: (plan: Parameters<typeof query>[0]) => {
      const { ast } = plan as {
        ast: { returning?: { alias: string }[]; projection?: { alias: string }[] };
      };
      const columns = (ast.returning ?? ast.projection ?? []).map(({ alias }) => alias);
      runtime.setNextResults([found ? [storedRow(subject, columns)] : []]);
      return query(plan);
    },
  });
  const collection = new Collection({ runtime: scope as never, context }, subject.model, {
    namespaceId: 'public',
  }) as unknown as Chain;
  const settled = await (async () => ({ rows: await call(change(collection)) }))().catch(
    (error: Error) => ({
      error: { ...error, name: error.name, message: error.message },
    }),
  );
  return {
    settled,
    sent: runtime.executions.map(({ operation, plan }) => ({
      operation,
      ast: 'ast' in plan ? plan.ast : undefined,
      params: plan.params,
    })),
  };
}

async function compareRoutes(calls: (subject: Subject) => readonly Call[], returning: boolean) {
  const counts = { skipped: 0, built: 0 };
  for (const subject of subjects) {
    const context = contextOf(
      returning ? subject.contract : withoutCapabilityKeys(subject.contract, ['returning']),
    );
    for (const change of changesOf(subject)) {
      for (const call of calls(subject)) {
        for (const found of [true, false]) {
          Object.assign(route, { full: false, skipped: 0 });
          const skipping = await outcomeOf(subject, context, change, call, found);
          counts[route.skipped > 0 ? 'skipped' : 'built']++;
          route.full = true;
          expect(skipping).toStrictEqual(await outcomeOf(subject, context, change, call, found));
        }
      }
    }
  }
  return counts;
}

describe('a write whose plan leaves out the steps that the rules fold away', () => {
  it.each(Object.entries(operations))(
    '%s() sends the same statements, and gives the same rows or error, as with every step planned',
    async (_, calls) => {
      const { skipped, built } = await compareRoutes(calls, true);

      expect(skipped).toBeGreaterThan(0);
      expect(built).toBeGreaterThan(0);
    },
  );

  it.each(Object.entries(operations))(
    '%s() leaves no step out on a database without RETURNING',
    async (_, calls) => {
      expect(await compareRoutes(calls, false)).toMatchObject({ skipped: 0 });
    },
  );
});
