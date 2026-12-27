import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { AnyExpression } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { describe, expect, it, vi } from 'vitest';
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

type Step = 'readBack' | 'lookupOfUpdateAll' | 'lookupOfUpdateFirst';

const route = vi.hoisted(() => ({
  full: false,
  ranAlone: false,
  skipped: new Set<string>(),
}));

vi.mock('../../src/statement-graph/skipped-steps', async (importOriginal) => {
  const steps = await importOriginal<typeof import('../../src/statement-graph/skipped-steps')>();
  const unlessFull = <Args extends unknown[], Skip>(
    step: Step,
    decide: (...args: Args) => Skip,
  ) => {
    return (...args: Args) => {
      const skip = route.full ? undefined : decide(...args);
      if (skip) route.skipped.add(step);
      return skip;
    };
  };
  return {
    writeReadBackBy: unlessFull('readBack', steps.writeReadBackBy),
    skipsLookupOfUpdateAll: unlessFull('lookupOfUpdateAll', steps.skipsLookupOfUpdateAll),
    skipsLookupOfUpdateFirst: unlessFull('lookupOfUpdateFirst', steps.skipsLookupOfUpdateFirst),
  };
});

const { addLone, entriesToRun } = Graph.prototype;
vi.spyOn(Graph.prototype, 'addLone').mockImplementation(function (this: Graph, ...args) {
  return route.full ? undefined : addLone.apply(this, args);
});
vi.spyOn(Graph.prototype, 'entriesToRun').mockImplementation(function (this: Graph) {
  const entries = entriesToRun.call(this);
  if (entries.length === 1) route.ranAlone = true;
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
  readonly relation?: string;
  readonly nested: readonly Data[];
}

const polymorphic = deserializeTestContract(polymorphicJson);
const withDefaults = deserializeTestContract(defaultsJson);
const task = { id: 1, title: 'A' };

const text = () => field.column(textColumn);

/** Tables without a primary key: one whose identity is its unique key, and two with none. */
const withoutPrimaryKey = defineContract({
  models: {
    Slot: model('Slot', { fields: { code: text().unique(), label: text() } }),
    Badge: model('Badge', { fields: { code: text().optional().unique(), label: text() } }),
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
  {
    model: 'Member',
    contract: deserializeTestContract(sharedTableJson),
    variant: 'staff',
    variants: ['staff', 'guest'],
    row: { id: 1, name: 'Ada', teamId: 3 },
    keys: [{ id: 1 }],
    field: 'name',
    nested: [{ team: (teams: Chain) => teams.connect({ id: 2 }) }],
  },
  ...['Slot', 'Badge', 'Log'].map(
    (name): Subject => ({
      model: name,
      contract: withoutPrimaryKey,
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
  selectedFields: ({ field }) => [(c) => c.select(field), (c) => c.select()],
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

const operations: Record<string, (subject: Subject) => readonly Call[]> = {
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

async function outcomeOf(
  subject: Subject,
  context: ExecutionContext<Contract<SqlStorage>>,
  change: (c: Chain) => Chain,
  call: Call,
  found: boolean,
) {
  const runtime = createMockRuntime();
  const { query, execute } = runtime;
  const sent: unknown[] = [];
  const scope = Object.assign(runtime, {
    transaction: async (run: (tx: unknown) => unknown) => {
      sent.push('BEGIN');
      const result = await run(scope);
      sent.push('COMMIT');
      return result;
    },
    query: (plan: Parameters<typeof query>[0]) => {
      const { ast } = plan as {
        ast: { returning?: { alias: string }[]; projection?: { alias: string }[] };
      };
      const columns = (ast.returning ?? ast.projection ?? []).map(({ alias }) => alias);
      runtime.setNextResults([found ? [storedRow(subject, columns)] : []]);
      sent.push({ ast, params: plan.params });
      return query(plan);
    },
    execute: (plan: Parameters<typeof execute>[0]) => {
      sent.push({ ast: plan.ast, params: plan.params });
      return execute(plan);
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
  return { settled, sent };
}

const capabilitySets = {
  'one-query includes': statedCapabilities.returning,
  'one query per relation': statedCapabilities.perRelation,
  'no RETURNING': statedCapabilities.withoutReturning,
};

/** Plans and runs every case both ways, and returns the steps that were left out, whether some case left none out, and whether some case ran a write without the states of its tables. Those are always made on the full side, so no case is compared with itself. */
async function compareRoutes(
  calls: (subject: Subject) => readonly Call[],
  capabilities: keyof typeof capabilitySets,
) {
  const skipped = new Set<string>();
  let builtInFull = false;
  let ranAlone = false;
  for (const subject of subjects) {
    const context = contextOf(withCapabilities(subject.contract, capabilitySets[capabilities]));
    for (const { name, apply } of changesOf(subject)) {
      for (const [index, call] of calls(subject).entries()) {
        for (const found of [true, false]) {
          route.full = false;
          route.skipped.clear();
          route.ranAlone = false;
          const skipping = await outcomeOf(subject, context, apply, call, found);
          for (const step of route.skipped) skipped.add(step);
          builtInFull ||= route.skipped.size === 0;
          ranAlone ||= route.ranAlone;
          route.full = true;
          route.ranAlone = false;
          const full = await outcomeOf(subject, context, apply, call, found);
          expect(route.ranAlone).toBe(false);
          expect(skipping, `${name}; call ${index}; ${found ? 'a row' : 'no row'}`).toStrictEqual(
            full,
          );
        }
      }
    }
  }
  return { skipped: [...skipped].sort(), builtInFull, ranAlone };
}

const stepsLeftOutBy: Record<string, readonly Step[]> = {
  create: ['readBack'],
  createAll: ['readBack'],
  createAndCount: [],
  upsert: ['readBack'],
  updateFirst: ['lookupOfUpdateFirst', 'readBack'],
  updateAll: ['lookupOfUpdateAll', 'readBack'],
  updateAndCount: [],
};

/** Those that return rows do so only for a table without a key, whose rows cannot be read back. */
const runsAloneWithoutReturning = [
  'create',
  'createAll',
  'createAndCount',
  'updateAll',
  'updateAndCount',
];

describe('a write whose plan leaves out the steps that the rules fold away', () => {
  describe.each(['one-query includes', 'one query per relation'] as const)('with %s', (set) => {
    it.each(Object.entries(operations))(
      '%s() sends the same statements, and gives the same rows or error, as with every step planned',
      async (operation, calls) => {
        expect(await compareRoutes(calls, set)).toEqual({
          skipped: stepsLeftOutBy[operation],
          builtInFull: true,
          ranAlone: operation !== 'upsert',
        });
      },
    );
  });

  it.each(Object.entries(operations))(
    '%s() leaves no step out on a database without RETURNING',
    async (operation, calls) => {
      expect(await compareRoutes(calls, 'no RETURNING')).toEqual({
        skipped: [],
        builtInFull: true,
        ranAlone: runsAloneWithoutReturning.includes(operation),
      });
    },
  );
});
