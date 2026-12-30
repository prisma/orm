import type { NamespaceId } from '@internal/contract/types';
import type { AsyncIterableResult } from '@internal/framework-components/runtime';
import { expectTypeOf, test } from 'vitest';
import type {
  CodecTypes,
  Contract,
} from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import type { MongoCollection } from '../src/collection';
import type {
  DotPath,
  FieldAccessor,
  FieldExpression,
  ResolveDotPathType,
} from '../src/field-accessor';
import type { MongoOrmClient } from '../src/mongo-orm';
import type { MongoPreparedCollection } from '../src/prepared-collection';
import type {
  CreateInput,
  EmbedRelationKeys,
  IncludedRow,
  IncludeResultFields,
  InferFullRow,
  InferRootRow,
  MongoIncludeSpec,
  MongoWhereFilter,
  NoIncludes,
  ReferenceRelationKeys,
  ResolvedCreateInput,
  UpdateInput,
  VariantCreateInput,
  VariantModelRow,
} from '../src/types';

// --- Root accessors ---

test('ORM client has root accessors matching roots section', () => {
  type Client = MongoOrmClient<Contract>;
  expectTypeOf<Client>().toHaveProperty('tasks');
  expectTypeOf<Client>().toHaveProperty('users');
});

test('root accessors are MongoCollection instances', () => {
  type Client = MongoOrmClient<Contract>;
  expectTypeOf<Client['tasks']>().toExtend<MongoCollection<Contract, 'Task'>>();
  expectTypeOf<Client['users']>().toExtend<MongoCollection<Contract, 'User'>>();
});

// --- Default row includes embedded fields ---

test('InferFullRow for User includes embedded addresses', () => {
  type UserRow = InferFullRow<Contract, 'User'>;
  expectTypeOf<UserRow>().toHaveProperty('_id');
  expectTypeOf<UserRow>().toHaveProperty('name');
  expectTypeOf<UserRow>().toHaveProperty('email');
  expectTypeOf<UserRow>().toHaveProperty('addresses');
});

test('embedded 1:N relation is an array of the embedded model row', () => {
  type UserRow = InferFullRow<Contract, 'User'>;
  type AddressRow = { street: string; city: string; zip: string };
  expectTypeOf<UserRow['addresses']>().toExtend<AddressRow[]>();
});

test('InferFullRow for Task includes embedded comments', () => {
  type TaskRow = InferFullRow<Contract, 'Task'>;
  expectTypeOf<TaskRow>().toHaveProperty('comments');
});

test('InferFullRow for models without embeds matches field row', () => {
  type AddressRow = InferFullRow<Contract, 'Address'>;
  expectTypeOf<AddressRow>().toHaveProperty('street');
  expectTypeOf<AddressRow>().toHaveProperty('city');
  expectTypeOf<AddressRow>().toHaveProperty('zip');
});

// --- Where filter keys constrained to model fields ---

test('where filter keys are constrained to model field names', () => {
  type UserFilter = MongoWhereFilter<Contract, 'User', CodecTypes>;
  expectTypeOf<UserFilter>().toHaveProperty('_id');
  expectTypeOf<UserFilter>().toHaveProperty('name');
  expectTypeOf<UserFilter>().toHaveProperty('email');
});

test('where filter rejects invalid field names', () => {
  type UserFilter = MongoWhereFilter<Contract, 'User', CodecTypes>;
  // @ts-expect-error 'nonexistent' is not a field on User
  void ({ nonexistent: 'value' } satisfies UserFilter);
});

test('where filter enforces value types from codec', () => {
  type UserFilter = MongoWhereFilter<Contract, 'User', CodecTypes>;
  void ({ name: 'Alice' } satisfies UserFilter);
});

test('object-based where() accepts MongoWhereFilter', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const filtered = col.where({ name: 'Alice' });
  expectTypeOf(filtered).toExtend<MongoCollection<Contract, 'User'>>();
});

// --- Include constrained to reference relations only ---

test('ReferenceRelationKeys picks only reference relations', () => {
  type TaskRefKeys = ReferenceRelationKeys<Contract, 'Task'>;
  expectTypeOf<TaskRefKeys>().toEqualTypeOf<'assignee'>();
});

test('EmbedRelationKeys picks only embed relations', () => {
  type TaskEmbedKeys = EmbedRelationKeys<Contract, 'Task'>;
  expectTypeOf<TaskEmbedKeys>().toEqualTypeOf<'comments'>();
});

test('MongoIncludeSpec only allows reference relation keys', () => {
  type TaskInclude = MongoIncludeSpec<Contract, 'Task'>;
  expectTypeOf<TaskInclude>().toHaveProperty('assignee');
  expectTypeOf<TaskInclude>().not.toHaveProperty('comments');
});

test('ReferenceRelationKeys picks reference relations on User', () => {
  type UserRefKeys = ReferenceRelationKeys<Contract, 'User'>;
  expectTypeOf<UserRefKeys>().toEqualTypeOf<'tasks'>();
});

// --- Polymorphic root returns discriminated union ---

test('InferRootRow for polymorphic model returns union with literal discriminator values', () => {
  type TaskRow = InferRootRow<Contract, 'Task'>;

  type BugRowPart = { severity: string };
  type FeatureRowPart = { priority: string; targetRelease: string };

  expectTypeOf<TaskRow>().toExtend<
    | ({ _id: string; title: string; type: 'bug'; assigneeId: string } & BugRowPart)
    | ({ _id: string; title: string; type: 'feature'; assigneeId: string } & FeatureRowPart)
  >();
});

test('TaskRow type field carries literal discriminator values', () => {
  type TaskRow = InferRootRow<Contract, 'Task'>;
  expectTypeOf<TaskRow['type']>().toEqualTypeOf<'bug' | 'feature'>();
});

test('discriminator narrows to Bug fields exclusively', () => {
  type TaskRow = InferRootRow<Contract, 'Task'>;
  const r = {} as TaskRow;
  if (r.type === 'bug') {
    expectTypeOf(r.severity).toMatchTypeOf<string>();
    // @ts-expect-error priority only exists on Feature variant
    r.priority;
    // @ts-expect-error targetRelease only exists on Feature variant
    r.targetRelease;
  }
});

test('discriminator narrows to Feature fields exclusively', () => {
  type TaskRow = InferRootRow<Contract, 'Task'>;
  const r = {} as TaskRow;
  if (r.type === 'feature') {
    expectTypeOf(r.priority).toMatchTypeOf<string>();
    expectTypeOf(r.targetRelease).toMatchTypeOf<string>();
    // @ts-expect-error severity only exists on Bug variant
    r.severity;
  }
});

test('InferRootRow for non-polymorphic model returns plain row', () => {
  type UserRow = InferRootRow<Contract, 'User'>;
  expectTypeOf<UserRow>().toHaveProperty('_id');
  expectTypeOf<UserRow>().toHaveProperty('name');
  expectTypeOf<UserRow>().toHaveProperty('email');
  expectTypeOf<UserRow>().toHaveProperty('addresses');
});

// --- VariantModelRow ---

test('VariantModelRow narrows to Bug-specific fields', () => {
  type BugRow = VariantModelRow<Contract, 'Task', 'bug'>;
  expectTypeOf<BugRow>().toHaveProperty('severity');
  expectTypeOf<BugRow>().toHaveProperty('_id');
  expectTypeOf<BugRow>().toHaveProperty('title');
  expectTypeOf<BugRow['type']>().toEqualTypeOf<'bug'>();
});

test('VariantModelRow narrows to Feature-specific fields', () => {
  type FeatureRow = VariantModelRow<Contract, 'Task', 'feature'>;
  expectTypeOf<FeatureRow>().toHaveProperty('priority');
  expectTypeOf<FeatureRow>().toHaveProperty('targetRelease');
  expectTypeOf<FeatureRow['type']>().toEqualTypeOf<'feature'>();
});

// --- Collection API type constraints ---

test('all() returns AsyncIterableResult of InferRootRow', () => {
  type Col = MongoCollection<Contract, 'User'>;
  type AllResult = ReturnType<Col['all']>;
  expectTypeOf<AllResult>().toExtend<AsyncIterableResult<InferRootRow<Contract, 'User'>>>();
});

test('first() returns Promise of InferRootRow or null', () => {
  type Col = MongoCollection<Contract, 'User'>;
  type FirstResult = ReturnType<Col['first']>;
  expectTypeOf<FirstResult>().toExtend<Promise<InferRootRow<Contract, 'User'> | null>>();
});

test('firstOrThrow() returns the first() row without null', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  expectTypeOf(col.firstOrThrow()).toEqualTypeOf<
    Promise<NonNullable<Awaited<ReturnType<typeof col.first>>>>
  >();
  expectTypeOf(col.firstOrThrow()).toExtend<Promise<InferRootRow<Contract, 'User'>>>();
  expectTypeOf<Parameters<typeof col.firstOrThrow>>().toEqualTypeOf<[]>();
});

test('include().firstOrThrow() returns the included row without null', () => {
  const col = ({} as MongoCollection<Contract, 'Task'>).include('assignee');
  expectTypeOf(col.firstOrThrow()).toEqualTypeOf<
    Promise<NonNullable<Awaited<ReturnType<typeof col.first>>>>
  >();
  expectTypeOf(col.firstOrThrow()).toExtend<
    Promise<InferRootRow<Contract, 'Task'> & { assignee: InferFullRow<Contract, 'User'> | null }>
  >();
});

test('include() accepts reference relation keys', () => {
  type Col = MongoCollection<Contract, 'Task'>;
  type IncludeParam = Parameters<Col['include']>[0];
  expectTypeOf<'assignee'>().toExtend<IncludeParam>();
});

test('include() rejects embed relation keys', () => {
  type Col = MongoCollection<Contract, 'Task'>;
  type IncludeParam = Parameters<Col['include']>[0];
  expectTypeOf<'comments'>().not.toExtend<IncludeParam>();
});

test('select() accepts model field keys', () => {
  type Col = MongoCollection<Contract, 'User'>;
  type SelectParam = Parameters<Col['select']>;
  expectTypeOf<['_id', 'name']>().toExtend<SelectParam>();
});

test('select() rejects unknown field names', () => {
  type Col = MongoCollection<Contract, 'User'>;
  type SelectParam = Parameters<Col['select']>[0];
  expectTypeOf<'nonexistent'>().not.toExtend<SelectParam>();
});

test('orderBy() accepts model field keys', () => {
  type Col = MongoCollection<Contract, 'User'>;
  type OrderParam = Parameters<Col['orderBy']>[0];
  expectTypeOf<{ name: 1 }>().toExtend<OrderParam>();
});

test('orderBy() rejects unknown field names', () => {
  type Col = MongoCollection<Contract, 'User'>;
  type OrderParam = Parameters<Col['orderBy']>[0];
  expectTypeOf<{ nonexistent: 1 }>().not.toExtend<OrderParam>();
});

// --- Chained method result types ---

test('where().select().all() returns rows of the selected fields only', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const result = col
    .where({} as never)
    .select('name')
    .all();
  expectTypeOf(result).toEqualTypeOf<AsyncIterableResult<{ name: string }>>();
});

test('select() adds to the fields an earlier select() chose, and _id only when selected', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  expectTypeOf(col.select('name').select('email').first()).toEqualTypeOf<
    Promise<{ name: string; email: string } | null>
  >();
  expectTypeOf(col.select('_id', 'name').firstOrThrow()).resolves.toHaveProperty('_id');
  expectTypeOf(col.select('name').firstOrThrow()).resolves.not.toHaveProperty('_id');
});

test('select() keeps included relations in the row', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  expectTypeOf(col.include('tasks').select('name').firstOrThrow()).toEqualTypeOf<
    Promise<{ name: string; tasks: InferFullRow<Contract, 'Task'>[] }>
  >();
});

test('select() narrows each variant row of a polymorphic model', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  expectTypeOf(col.select('title', 'type').firstOrThrow()).toEqualTypeOf<
    Promise<{ title: string; type: 'bug' } | { title: string; type: 'feature' }>
  >();
});

test('select() narrows the prepared reads and the reads behind updateAll and deleteAll', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const selected = col.where({ name: 'x' }).select('name');
  expectTypeOf(selected._row).toEqualTypeOf<{ name: string } | undefined>();
  expectTypeOf(selected.prepared).toEqualTypeOf<MongoPreparedCollection<{ name: string }>>();
  expectTypeOf(selected.updateAll({ email: 'x' })).toEqualTypeOf<
    AsyncIterableResult<{ name: string }>
  >();
  expectTypeOf(selected.deleteAll()).toEqualTypeOf<AsyncIterableResult<{ name: string }>>();
});

test('select() narrows the rows every write returns', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const selected = col.where({ name: 'x' }).select('name');
  const user = { name: 'Ann', email: 'a@x.io', loginCount: 1, tags: [], homeAddress: null };
  expectTypeOf(selected.create(user)).toEqualTypeOf<Promise<{ name: string }>>();
  expectTypeOf(selected.createAll([user])).toEqualTypeOf<AsyncIterableResult<{ name: string }>>();
  expectTypeOf(selected.updateFirst({ email: 'b@x.io' })).toEqualTypeOf<
    Promise<{ name: string } | null>
  >();
  expectTypeOf(selected.deleteFirst()).toEqualTypeOf<Promise<{ name: string } | null>>();
  expectTypeOf(selected.upsert({ create: user, update: { email: 'b@x.io' } })).toEqualTypeOf<
    Promise<{ name: string }>
  >();
});

test('select() with no fields leaves the row type as it was', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  expectTypeOf(col.select().first()).toEqualTypeOf<ReturnType<typeof col.first>>();
  expectTypeOf(col.select('name').select().first()).toEqualTypeOf<
    Promise<{ name: string } | null>
  >();
});

type AssigneeRelation<Nullable extends boolean> = {
  readonly to: { readonly namespace: 'unbound' & NamespaceId; readonly model: 'User' };
  readonly cardinality: 'N:1';
  readonly nullable: Nullable;
  readonly on: {
    readonly localFields: readonly ['assigneeId'];
    readonly targetFields: readonly ['_id'];
  };
};

type ContractWithAssignee<Nullable extends boolean> = Omit<Contract, 'domain'> & {
  readonly domain: {
    readonly namespaces: {
      readonly unbound: {
        readonly models: {
          readonly User: Contract['domain']['namespaces']['unbound']['models']['User'];
          readonly Task: Omit<
            Contract['domain']['namespaces']['unbound']['models']['Task'],
            'relations'
          > & { readonly relations: { readonly assignee: AssigneeRelation<Nullable> } };
        };
      };
    };
  };
};

type IncludedAssignee<Nullable extends boolean> = IncludeResultFields<
  ContractWithAssignee<Nullable>,
  'Task',
  { assignee: true }
>['assignee'];

test('an explicit nullable: false relation includes a non-null row', () => {
  expectTypeOf<IncludedAssignee<false>>().toEqualTypeOf<
    InferFullRow<ContractWithAssignee<false>, 'User'>
  >();
});

test('an explicit nullable: true relation includes row | null', () => {
  expectTypeOf<IncludedAssignee<true>>().toEqualTypeOf<InferFullRow<
    ContractWithAssignee<true>,
    'User'
  > | null>();
});

test('a relation whose nullable is widened to boolean includes row | null', () => {
  expectTypeOf<IncludedAssignee<boolean>>().toEqualTypeOf<InferFullRow<
    ContractWithAssignee<boolean>,
    'User'
  > | null>();
});

test('include().first() returns row with included relation field', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  const result = col.include('assignee').first();
  expectTypeOf(result).toExtend<
    Promise<
      (InferRootRow<Contract, 'Task'> & { assignee: InferFullRow<Contract, 'User'> | null }) | null
    >
  >();
});

test('include().all() returns rows with included relation field', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  const result = col.include('assignee').all();
  expectTypeOf(result).toExtend<
    AsyncIterableResult<
      InferRootRow<Contract, 'Task'> & { assignee: InferFullRow<Contract, 'User'> | null }
    >
  >();
});

test('all() without include() does not have relation field', () => {
  type Row = IncludedRow<Contract, 'Task'>;
  expectTypeOf<Row>().not.toHaveProperty('assignee');
});

test('where().orderBy().offset().limit().all() preserves row type', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const result = col
    .where({} as never)
    .orderBy({ name: 1 })
    .offset(10)
    .limit(5)
    .all();
  expectTypeOf(result).toExtend<AsyncIterableResult<InferRootRow<Contract, 'User'>>>();
});

test('select() rejects nonexistent field after chaining', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const chained = col.where({} as never);
  type SelectParam = Parameters<typeof chained.select>[0];
  expectTypeOf<'nonexistent'>().not.toExtend<SelectParam>();
});

// --- VariantCreateInput ---

test('VariantCreateInput includes base + variant fields minus _id and discriminator', () => {
  type BugCreate = VariantCreateInput<Contract, 'Task', 'bug'>;
  expectTypeOf<BugCreate>().toHaveProperty('title');
  expectTypeOf<BugCreate>().toHaveProperty('assigneeId');
  expectTypeOf<BugCreate>().toHaveProperty('severity');
  expectTypeOf<BugCreate>().not.toHaveProperty('type');
});

test('VariantCreateInput excludes other variant fields', () => {
  type BugCreate = VariantCreateInput<Contract, 'Task', 'bug'>;
  expectTypeOf<BugCreate>().not.toHaveProperty('priority');
  expectTypeOf<BugCreate>().not.toHaveProperty('targetRelease');
});

test('ResolvedCreateInput falls through to CreateInput when TVariantValue is never', () => {
  type Resolved = ResolvedCreateInput<Contract, 'Task', never>;
  type Expected = CreateInput<Contract, 'Task'>;
  expectTypeOf<Resolved>().toEqualTypeOf<Expected>();
});

test('ResolvedCreateInput resolves to VariantCreateInput when variant is specified', () => {
  type Resolved = ResolvedCreateInput<Contract, 'Task', 'bug'>;
  type Expected = VariantCreateInput<Contract, 'Task', 'bug'>;
  expectTypeOf<Resolved>().toEqualTypeOf<Expected>();
});

test('variant().create() accepts variant-specific fields without discriminator', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  const bug = col.variant('bug');
  type CreateParam = Parameters<typeof bug.create>[0];
  expectTypeOf<CreateParam>().toHaveProperty('title');
  expectTypeOf<CreateParam>().toHaveProperty('severity');
  expectTypeOf<CreateParam>().not.toHaveProperty('type');
});

test('non-variant create() uses base CreateInput', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  type CreateParam = Parameters<typeof col.create>[0];
  expectTypeOf<CreateParam>().toHaveProperty('type');
  expectTypeOf<CreateParam>().toHaveProperty('title');
});

test('variant() preserves TVariantValue through chaining', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  const chained = col
    .variant('bug')
    .where({} as never)
    .limit(10);
  type CreateParam = Parameters<typeof chained.create>[0];
  expectTypeOf<CreateParam>().toHaveProperty('severity');
  expectTypeOf<CreateParam>().not.toHaveProperty('type');
});

test('variant() accepts a declared discriminator value', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  expectTypeOf(col.variant('bug')).toEqualTypeOf<
    MongoCollection<Contract, 'Task', NoIncludes, 'bug'>
  >();
});

test('variant() rejects a variant model name', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  // @ts-expect-error variant() takes a discriminator value, not a model name
  col.variant('Bug');
});

test('variant() rejects an undeclared discriminator value', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  // @ts-expect-error 'epic' is not a declared discriminator value of Task
  col.variant('epic');
});

test('variant() cannot be called on a non-polymorphic receiver', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  // @ts-expect-error User declares no discriminator values
  col.variant('bug');
});

test('variant() keeps a union of values', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  const value = 'bug' as 'bug' | 'feature';
  expectTypeOf(col.variant(value)).toEqualTypeOf<
    MongoCollection<Contract, 'Task', NoIncludes, 'bug' | 'feature'>
  >();
  expectTypeOf<VariantModelRow<Contract, 'Task', 'bug' | 'feature'>>().toEqualTypeOf<
    VariantModelRow<Contract, 'Task', 'bug'> | VariantModelRow<Contract, 'Task', 'feature'>
  >();
});

test('variant() cannot be called on a collection with a variant selected', () => {
  const col = {} as MongoCollection<Contract, 'Task'>;
  expectTypeOf(col.where({ title: 'X' }).variant('bug')).not.toBeNever();
  const bugs = col.variant('bug');
  // @ts-expect-error a variant is already selected; select from the base collection
  bugs.variant('feature');
  const value = 'bug' as 'bug' | 'feature';
  // @ts-expect-error a variant is already selected, even when it is a union
  col.variant(value).variant('bug');
});

test('a variant helper result rejects a second variant selection', () => {
  const tasks = {} as MongoCollection<Contract, 'Task'>;
  const bugs = () => tasks.variant('bug');
  expectTypeOf(bugs().where({ title: 'X' })).not.toBeNever();
  // @ts-expect-error bugs() already selected a variant
  bugs().variant('feature');
});

test('a variant collection updates its own fields by object', () => {
  const bugs = ({} as MongoCollection<Contract, 'Task'>).variant('bug').where({ title: 'Crash' });
  expectTypeOf<{ severity: string; title: string }>().toExtend<
    UpdateInput<Contract, 'Task', 'bug'>
  >();
  expectTypeOf<{ priority: string }>().not.toExtend<UpdateInput<Contract, 'Task', 'bug'>>();
  bugs.updateFirst({ severity: 'high' });
  bugs.updateAll({ severity: 'high' });
  bugs.upsert({
    create: { title: 'Crash', assigneeId: 'a1', severity: 'high', comments: [] },
    update: { severity: 'low' },
  });
  // @ts-expect-error priority is a Feature field
  bugs.updateFirst({ priority: 'p1' });
});

test('a variant collection updates its own fields by callback', () => {
  const bugs = ({} as MongoCollection<Contract, 'Task'>).variant('bug').where({ title: 'Crash' });
  bugs.updateFirst((u) => [u.severity.set('high'), u.title.set('Crash')]);
  bugs.updateAll((u) => [u.severity.set('high')]);
  bugs.updateAndCount((u) => [u.severity.unset()]);
  bugs.upsert({
    create: { title: 'Crash', assigneeId: 'a1', severity: 'high', comments: [] },
    update: (u) => [u.severity.set('low')],
  });
  // @ts-expect-error priority is a Feature field
  bugs.updateFirst((u) => [u.priority.set('p1')]);
});

test('the base collection does not update variant fields', () => {
  const tasks = ({} as MongoCollection<Contract, 'Task'>).where({ title: 'Crash' });
  // @ts-expect-error severity is a Bug field; select the variant to update it
  tasks.updateFirst({ severity: 'high' });
  // @ts-expect-error severity is a Bug field; select the variant to update it
  tasks.updateFirst((u) => [u.severity.set('high')]);
});

test('a zero-argument custom helper exposes the variant collection and create input', () => {
  const tasks = {} as MongoCollection<Contract, 'Task'>;
  const bugs = () => tasks.variant('bug');
  expectTypeOf(bugs).returns.toEqualTypeOf<MongoCollection<Contract, 'Task', NoIncludes, 'bug'>>();
  expectTypeOf<Parameters<ReturnType<typeof bugs>['create']>[0]>().toEqualTypeOf<
    VariantCreateInput<Contract, 'Task', 'bug'>
  >();
});

// --- 1:N reference relation include ---

test('include() on 1:N reference relation returns array type', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const result = col.include('tasks').first();
  expectTypeOf(result).toExtend<
    Promise<(InferRootRow<Contract, 'User'> & { tasks: InferFullRow<Contract, 'Task'>[] }) | null>
  >();
});

test('include() on 1:N reference relation all() returns array type', () => {
  const col = {} as MongoCollection<Contract, 'User'>;
  const result = col.include('tasks').all();
  expectTypeOf(result).toExtend<
    AsyncIterableResult<
      InferRootRow<Contract, 'User'> & { tasks: InferFullRow<Contract, 'Task'>[] }
    >
  >();
});

// --- Field accessor types ---

test('FieldAccessor has FieldExpression for scalar fields', () => {
  type Accessor = FieldAccessor<Contract, 'User', CodecTypes>;
  expectTypeOf<Accessor['name']>().toExtend<FieldExpression<string>>();
  expectTypeOf<Accessor['loginCount']>().toExtend<FieldExpression<number>>();
});

test('FieldAccessor has FieldExpression for array fields', () => {
  type Accessor = FieldAccessor<Contract, 'User', CodecTypes>;
  expectTypeOf<Accessor['tags']>().toExtend<FieldExpression<string[]>>();
});

test('FieldAccessor resolves value-object field to concrete type, not unknown', () => {
  type Accessor = FieldAccessor<Contract, 'User', CodecTypes>;
  type HomeAddressExpr = Accessor['homeAddress'];

  // @ts-expect-error set() rejects a number when field type is value-object
  void ({} as HomeAddressExpr).set(42);
});

test('DotPath resolves value object dot-paths', () => {
  type Paths = DotPath<Contract, 'User'>;
  expectTypeOf<'homeAddress.city'>().toExtend<Paths>();
  expectTypeOf<'homeAddress.country'>().toExtend<Paths>();
});

test('DotPath rejects invalid paths', () => {
  type Paths = DotPath<Contract, 'User'>;
  expectTypeOf<'homeAddress.nonexistent'>().not.toExtend<Paths>();
  expectTypeOf<'nonexistent.field'>().not.toExtend<Paths>();
});

test('ResolveDotPathType resolves to scalar type', () => {
  type CityType = ResolveDotPathType<Contract, 'User', 'homeAddress.city'>;
  expectTypeOf<CityType>().toEqualTypeOf<string>();
});

test('FieldExpression inc/mul restricted to numeric types', () => {
  type StringExpr = FieldExpression<string>;
  type NumberExpr = FieldExpression<number>;

  // @ts-expect-error inc is not available on string fields
  void ({} as StringExpr).inc(1);
  // @ts-expect-error mul is not available on string fields
  void ({} as StringExpr).mul(2);

  void ({} as NumberExpr).inc(1);
  void ({} as NumberExpr).mul(2);
});

test('FieldExpression inc/mul available on nullable numeric types', () => {
  type NullableNumberExpr = FieldExpression<number | null>;
  type NullableBigintExpr = FieldExpression<bigint | null>;
  type NullableStringExpr = FieldExpression<string | null>;

  expectTypeOf<Parameters<NullableNumberExpr['inc']>>().toEqualTypeOf<[value: number]>();
  expectTypeOf<Parameters<NullableNumberExpr['mul']>>().toEqualTypeOf<[value: number]>();
  expectTypeOf<Parameters<NullableBigintExpr['inc']>>().toEqualTypeOf<[value: bigint]>();
  expectTypeOf<NullableStringExpr>().not.toHaveProperty('inc');
  expectTypeOf<FieldExpression<null>>().not.toHaveProperty('inc');
  expectTypeOf<FieldExpression<never>>().not.toHaveProperty('inc');
});

test('FieldExpression inc/mul on a bigint take a bigint', () => {
  type BigintExpr = FieldExpression<bigint>;

  expectTypeOf<Parameters<BigintExpr['inc']>>().toEqualTypeOf<[value: bigint]>();
  expectTypeOf<Parameters<BigintExpr['mul']>>().toEqualTypeOf<[value: bigint]>();
  // @ts-expect-error a bigint field is not incremented by a number
  void ({} as BigintExpr).inc(1);
});
