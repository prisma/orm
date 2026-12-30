import { isDeepStrictEqual } from 'node:util';
import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { AnyExpression } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { expect, vi } from 'vitest';
import { Collection } from '../../src/collection';
import { all, and, or } from '../../src/filters';
import { Graph } from '../../src/statement-graph/graph';
import type { CollectionState } from '../../src/types';
import { defineContract, field, model } from '../contract-builder';
import polymorphicJson from '../fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import sharedTableJson from '../fixtures/polymorphism-shared-table/generated/contract.json' with {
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
  statedCapabilities,
  withCapabilities,
} from '../helpers';
import { addInsertOrUpdateWithStates } from './add-insert-or-update-with-states';
import { route } from './skipped-steps-switch';

const { addPlainInsert, addUpdate, entriesWithoutAddingStates } = Graph.prototype;
vi.spyOn(Graph.prototype, 'addPlainInsert').mockImplementation(function (this: Graph, ...args) {
  return (route.full ? addInsertOrUpdateWithStates : addPlainInsert).apply(this, args);
});
vi.spyOn(Graph.prototype, 'addUpdate').mockImplementation(function (this: Graph, ...args) {
  return (route.full ? addInsertOrUpdateWithStates : addUpdate).apply(this, args);
});
vi.spyOn(Graph.prototype, 'entriesWithoutAddingStates').mockImplementation(function (this: Graph) {
  const entries = entriesWithoutAddingStates.call(this);
  if (entries.some(({ statesLeftOut }) => statesLeftOut)) route.ranWithoutStates = true;
  return entries;
});

type Data = Record<string, unknown>;
type Fields = Record<
  string,
  {
    eq(value: unknown): AnyExpression;
    neq(value: unknown): AnyExpression;
    in(values: readonly unknown[]): AnyExpression;
    some(): AnyExpression;
    asc(): unknown;
  }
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
  connect(key: Data): unknown;
  create(data: Data): Promise<unknown>;
  createAll(rows: readonly Data[], options?: Data): PromiseLike<unknown>;
  updateFirst(data: unknown): Promise<unknown>;
  updateAll(data: unknown): PromiseLike<unknown>;
  createAndCount(rows: readonly Data[]): Promise<number>;
  updateAndCount(data: unknown): Promise<number>;
  upsert(input: Data): Promise<unknown>;
  deleteFirst(): Promise<unknown>;
  deleteAll(): PromiseLike<unknown>;
  deleteAndCount(): Promise<number>;
}

interface Subject {
  readonly model: string;
  readonly contract: Contract<SqlStorage>;
  readonly variant?: string;
  readonly variants: readonly string[];
  readonly row: Data;
  /** Each names one row by a unique key. */
  readonly keys: readonly Data[];
  readonly field: string;
  /** A field that only the variant has. */
  readonly variantField?: string;
  readonly relation?: string;
  readonly nested: readonly Data[];
}

const polymorphic = deserializeTestContract(polymorphicJson);
const withDefaults = deserializeTestContract(defaultsJson);
const task = { id: 1, title: 'A' };

const text = () => field.column(textColumn);

/** Tables without a primary key: one whose identity is its unique key, and two with none. `Seat` has a primary key beside a unique key that can be null. */
const smallTables = defineContract({
  models: {
    Slot: model('Slot', { fields: { code: text().unique(), label: text() } }),
    Badge: model('Badge', { fields: { code: text().optional().unique(), label: text() } }),
    Seat: model('Seat', {
      fields: {
        id: field.column(int4Column).id(),
        code: text().optional().unique(),
        label: text(),
      },
    }),
    Log: model('Log', { fields: { code: field.column(int4Column), label: text() } }),
  },
});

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
    variantField: 'role',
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
      variantField: variant === 'bug' ? 'severity' : 'priority',
      relation: 'comments',
      nested: [],
    }),
  ),
  {
    model: 'Member',
    contract: deserializeTestContract(sharedTableJson),
    variant: 'staff',
    variants: ['staff', 'guest'],
    row: { id: 1, name: 'Ada', teamId: 3 },
    keys: [{ id: 1 }],
    field: 'name',
    variantField: 'teamId',
    nested: [{ team: (teams: Chain) => teams.connect({ id: 2 }) }],
  },
  {
    model: 'Seat',
    contract: smallTables,
    variants: [],
    row: { id: 1, code: 'A', label: 'before' },
    keys: [{ id: 1 }, { code: 'A' }],
    field: 'label',
    nested: [],
  },
  ...['Slot', 'Badge', 'Log'].map(
    (name): Subject => ({
      model: name,
      contract: smallTables,
      variants: [],
      row: { code: name === 'Log' ? 1 : 'A', label: 'before' },
      keys: name === 'Log' ? [] : [{ code: 'A' }],
      field: 'label',
      nested: [],
    }),
  ),
];

function fieldOf(fields: Fields, name: string): Fields[string] {
  const accessor = fields[name];
  if (accessor === undefined) throw new Error(`no field ${name}`);
  return accessor;
}

/** What a caller can do to each part of a collection's state. A new part does not compile until it has its cases. */
const statesOf = {
  tables: () => [],
  variantFilter: () => [],
  whereCalled: () => [(c) => c.where({})],
  whereAll: () => [(c) => c.where(all())],
  filters: ({ keys, field, relation }) => [
    ...keys.map((key) => (c: Chain) => c.where(key)),
    ...keys.flatMap((key) =>
      Object.keys(key).map((name) => (c: Chain) => c.where({ [name]: null })),
    ),
    ...keys.map((key) => (c: Chain) => c.where(Object.fromEntries(Object.entries(key).slice(1)))),
    (c) => c.where({ [field]: 'before' }),
    (c) => c.where((fields: Fields) => fieldOf(fields, field).neq('before')),
    (c) => c.where((fields: Fields) => fieldOf(fields, field).in(['before', 'after'])),
    ...keys.flatMap((key) => {
      const named = (fields: Fields) =>
        and(...Object.entries(key).map(([name, value]) => fieldOf(fields, name).eq(value)));
      return [
        (c: Chain) =>
          c.where((fields: Fields) => or(named(fields), fieldOf(fields, field).eq('before'))),
        (c: Chain) =>
          c.where((fields: Fields) =>
            and(...Object.entries(key).map(([name, value]) => fieldOf(fields, name).in([value]))),
          ),
      ];
    }),
    ...(relation === undefined
      ? []
      : [(c: Chain) => c.where((fields: Fields) => fieldOf(fields, relation).some())]),
  ],
  variantValue: ({ variants }) => variants.map((variant) => (c) => c.variant(variant)),
  selectedFields: ({ field, variantField }) => [
    (c) => c.select(field),
    (c) => c.select(),
    ...(variantField === undefined
      ? []
      : [(c: Chain) => c.select(variantField), (c: Chain) => c.select(variantField, field)]),
  ],
  includes: ({ relation, field }) =>
    relation === undefined
      ? []
      : [(c) => c.include(relation), (c) => c.select(field).include(relation)],
  orderBy: ({ field }) => [(c) => c.orderBy((fields) => fieldOf(fields, field).asc())],
  cursor: ({ field }) => [
    (c) => c.orderBy((fields) => fieldOf(fields, field).asc()).cursor({ [field]: 'A' }),
  ],
  distinct: ({ field }) => [(c) => c.distinct(field)],
  distinctOn: ({ field }) => [(c) => c.distinctOn(field)],
  limit: () => [(c) => c.limit(0), (c) => c.limit(1), (c) => c.limit(2)],
  offset: () => [(c) => c.offset(0), (c) => c.offset(1)],
  locking: () => [(c) => c.forUpdate()],
} satisfies Record<keyof CollectionState, (subject: Subject) => readonly ((c: Chain) => Chain)[]>;

const unchanged = (c: Chain) => c;

interface Change {
  readonly name: string;
  readonly apply: (c: Chain) => Chain;
}

/** Each change to the state, on a collection with no condition and on ones that name a row, of the model and of each variant. */
function changesOf(subject: Subject): readonly Change[] {
  const changes = Object.entries(statesOf).flatMap(([part, changesTo]): readonly Change[] =>
    changesTo(subject).map((apply, index) => ({ name: `${part} ${index}`, apply })),
  );
  const conditions: readonly Change[] = [
    { name: 'no condition', apply: unchanged },
    ...subject.keys.map((key) => ({
      name: `where ${Object.keys(key).join(', ')}`,
      apply: (c: Chain) => c.where(key),
    })),
  ];
  const models: readonly Change[] = [
    { name: subject.model, apply: unchanged },
    ...subject.variants.map((variant) => ({
      name: `${subject.model} ${variant}`,
      apply: (c: Chain) => c.variant(variant),
    })),
  ];
  return models.flatMap((model) =>
    conditions.flatMap((condition) =>
      [{ name: 'no change', apply: unchanged }, ...changes].map((change) => ({
        name: [model.name, condition.name, change.name].join('; '),
        apply: (c: Chain) => change.apply(condition.apply(model.apply(c))),
      })),
    ),
  );
}

type Call = (c: Chain) => PromiseLike<unknown>;

export const operations: Record<string, (subject: Subject) => readonly Call[]> = {
  create: ({ row, nested, variant }) => {
    const through = (c: Chain) => (variant === undefined ? c : c.variant(variant));
    return [
      (c) => through(c).create(row),
      (c) => through(c).create({ ...row, noSuchField: 1 }),
      ...nested.map((related) => (c: Chain) => through(c).create({ ...row, ...related })),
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
  createAndCount: ({ row, field, variant }) => {
    const through = (c: Chain) => (variant === undefined ? c : c.variant(variant));
    return [
      (c) => through(c).createAndCount([row]),
      (c) => through(c).createAndCount([row, { ...row, [field]: undefined }]),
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
  updateAndCount: (subject) => updatesOf(subject).map((data) => (c) => c.updateAndCount(data)),
  deleteFirst: () => [(c) => c.deleteFirst()],
  deleteAll: () => [(c) => c.deleteAll()],
  deleteAndCount: () => [(c) => c.deleteAndCount()],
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

function contextOf(contract: Contract<SqlStorage>): ExecutionContext<Contract<SqlStorage>> {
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

/** A database that records what it is sent, and finds the subject's row or none. */
function recordingRuntime(subject: Subject) {
  const runtime = createMockRuntime();
  const { query, execute } = runtime;
  const database = { found: true, sent: [] as unknown[] };
  const scope = Object.assign(runtime, {
    transaction: async (run: (tx: unknown) => unknown) => {
      database.sent.push('BEGIN');
      const result = await run(scope);
      database.sent.push('COMMIT');
      return result;
    },
    query: (plan: Parameters<typeof query>[0]) => {
      const { ast } = plan as {
        ast: { returning?: { alias: string }[]; projection?: { alias: string }[] };
      };
      const columns = (ast.returning ?? ast.projection ?? []).map(({ alias }) => alias);
      runtime.setNextResults([database.found ? [storedRow(subject, columns)] : []]);
      database.sent.push({ ast, params: plan.params });
      return query(plan);
    },
    execute: (plan: Parameters<typeof execute>[0]) => {
      database.sent.push({ ast: plan.ast, params: plan.params });
      return execute(plan);
    },
  });
  return { database, scope };
}

/** Applies `change` once, for every call on the result: a collection does not change after it is made. */
function changed(collection: Chain, change: (c: Chain) => Chain): () => Chain {
  try {
    const result = change(collection);
    return () => result;
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

async function settle(call: () => PromiseLike<unknown>) {
  try {
    return { rows: await call() };
  } catch (thrown) {
    const error = thrown as Error;
    return { error: { ...error, name: error.name, message: error.message } };
  }
}

const capabilitySets = {
  'one-query includes': statedCapabilities.returning,
  'one query per relation': statedCapabilities.perRelation,
  'no RETURNING': statedCapabilities.withoutReturning,
};

/** Plans and runs every case twice, once as in production and once with `route.full`, where no step and no `State` node is left out, and expects the same from both. From the runs as in production it returns `skipped`, the steps that were left out, `builtInFull`, whether at least one case left out no step, and `ranWithoutStates`, whether at least one case ran a write without its `State` nodes. */
export async function compareRoutes(
  calls: (subject: Subject) => readonly Call[],
  capabilities: keyof typeof capabilitySets,
) {
  const skipped = new Set<string>();
  let builtInFull = false;
  let ranWithoutStates = false;
  for (const subject of subjects) {
    const context = contextOf(withCapabilities(subject.contract, capabilitySets[capabilities]));
    const { database, scope } = recordingRuntime(subject);
    const collection = new Collection({ runtime: scope as never, context }, subject.model, {
      namespaceId: 'public',
    }) as unknown as Chain;
    const outcomeOf = async (call: Call, chain: () => Chain) => {
      const sent: unknown[] = [];
      database.sent = sent;
      return { settled: await settle(async () => call(chain())), sent };
    };
    const subjectCalls = calls(subject);
    for (const { name, apply } of changesOf(subject)) {
      const chain = changed(collection, apply);
      for (const [index, call] of subjectCalls.entries()) {
        for (const found of [true, false]) {
          database.found = found;
          route.full = false;
          route.skipped.clear();
          route.ranWithoutStates = false;
          const skipping = await outcomeOf(call, chain);
          for (const step of route.skipped) skipped.add(step);
          builtInFull ||= route.skipped.size === 0;
          ranWithoutStates ||= route.ranWithoutStates;
          route.full = true;
          route.ranWithoutStates = false;
          const full = await outcomeOf(call, chain);
          if (route.ranWithoutStates)
            expect.fail(
              `${name}; call ${index}: this test compares two runs of each call. The first is the same as in production, where Graph can leave State nodes out. The second must add every State node, but it left some out, so the comparison proves nothing. Probably a method of Graph that leaves them out is not mocked: add a mock for it in skipped-steps-cases.ts, next to those for addPlainInsert and addUpdate.`,
            );
          if (!isDeepStrictEqual(skipping, full)) {
            const label = `${name}; call ${index}; ${found ? 'a row' : 'no row'}`;
            expect(skipping, label).toStrictEqual(full);
          }
        }
      }
    }
  }
  return { skipped: [...skipped].sort(), builtInFull, ranWithoutStates };
}
