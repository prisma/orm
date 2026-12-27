import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it, vi } from 'vitest';
import { Collection } from '../src/collection';
import { all } from '../src/filters';
import { optionalFilters } from '../src/optional-filters';
import { orm } from '../src/orm';
import { createChainingOrm, PostCollection } from './collection-chaining-fixture';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import polyContractJson from './fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import type { Contract as ScopeNamespaceContract } from './fixtures/scope-namespace/generated/contract';
import scopeNamespaceJson from './fixtures/scope-namespace/generated/contract.json' with {
  type: 'json',
};
import {
  buildStiPolyContract,
  buildTestContextFromContract,
  createMockRuntime,
  getTestContext,
} from './helpers';

const notACollection = expect.objectContaining({
  code: 'ORM.ARGUMENT_INVALID',
  message: 'optionalFilters returns a function for with(), not a condition',
  nextActions: [
    { kind: 'user-choice', label: 'Write .with(optionalFilters({ … })) on the collection.' },
  ],
  meta: expect.objectContaining({ problem: 'not-a-collection' }),
});

describe('optionalFilters', () => {
  it('filters on each value that is set and skips each that is undefined', () => {
    const { db } = createChainingOrm();
    const filtered = db.Post.with(optionalFilters({ title: 'a', views: undefined, userId: 1 }));
    expect(filtered).toBeInstanceOf(PostCollection);
    expect(filtered.state).toEqual(db.Post.where({ title: 'a', userId: 1 }).state);
  });

  it.each([
    ['null', { userId: null }],
    ['0', { views: 0 }],
    ['an empty string', { title: '' }],
  ])('filters on %s', (_, values) => {
    const { db } = createChainingOrm();
    expect(db.Post.with(optionalFilters(values)).state).toEqual(db.Post.where(values).state);
  });

  it.each([
    [{ id: false, title: '', userId: null, views: 0, embedding: undefined }],
    [{ id: 0n, views: Number.NaN, title: undefined }],
  ])('passes every value that is not undefined to where: %o', (values) => {
    const { db } = createChainingOrm();
    const posts = db.Post.recent();
    const filtered = posts.where(all());
    const where = vi.spyOn(posts, 'where').mockImplementation(() => filtered);
    Reflect.apply(posts.with, posts, [optionalFilters(values)]);
    expect(where.mock.calls).toEqual([
      [Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))],
    ]);
  });

  it.each([
    ['whose value is set', { title: 'a', bogus: 1 }],
    ['whose value is undefined', { title: 'a', bogus: undefined }],
    ['when every value is undefined', { bogus: undefined }],
  ])('refuses a field the model does not have %s', (_, values) => {
    const { db } = createChainingOrm();
    expect(() => Reflect.apply(db.Post.with, db.Post, [optionalFilters(values)])).toThrow(
      expect.objectContaining({
        code: 'ORM.FIELD_UNKNOWN',
        message: 'Model "Post" has no field "bogus"',
        why: 'optionalFilters adds a filter for each key of the object it is given, so every key must be a field of Post. An object taken whole from a request has the keys its caller chose.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Name the fields to filter on, one by one, as in const { status } = input; optionalFilters({ status }).',
          },
        ],
        meta: { model: 'Post', field: 'bogus', method: 'optionalFilters' },
      }),
    );
  });

  it.each([
    ['every value is undefined', { title: undefined, views: undefined }],
    ['there are no values', {}],
  ])('returns the receiver itself when %s', (_, values) => {
    const { db } = createChainingOrm();
    const posts = db.Post.recent();
    expect(posts.with(optionalFilters(values))).toBe(posts);
  });

  it('adds its filters to the ones before it', () => {
    const { db } = createChainingOrm();
    const filtered = db.Post.where({ userId: 1 }).with(optionalFilters({ title: 'a' }));
    expect(filtered.state).toEqual(db.Post.where({ userId: 1 }).where({ title: 'a' }).state);
  });

  it('reads the keys and values when optionalFilters is called, not when with runs', () => {
    const { db } = createChainingOrm();
    const values: { title?: string | undefined; bogus?: string } = { title: undefined };
    const titled = optionalFilters(values);
    values.title = 'a';
    values.bogus = 'b';
    expect(Reflect.apply(db.Post.with, db.Post, [titled])).toBe(db.Post);
  });

  it('filters the related rows inside an include refinement', async () => {
    const { db, runtime } = createChainingOrm();
    await db.Post.include('comments', (comments) => comments.with(optionalFilters({ body: 'x' })))
      .all()
      .toArray();
    await db.Post.include('comments', (comments) => comments.where({ body: 'x' }))
      .all()
      .toArray();
    const [applied, direct] = runtime.executions;
    expect(applied?.plan.ast).toBeDefined();
    expect(applied?.plan.ast).toEqual(direct?.plan.ast);
  });

  it('filters a collection in a named namespace', () => {
    const contract = new PostgresContractSerializer().deserializeContract<ScopeNamespaceContract>(
      scopeNamespaceJson,
    );
    const client = orm({
      runtime: createMockRuntime(),
      context: buildTestContextFromContract(contract),
    });
    const audits = client.scope.Audit;
    expect(audits.with(optionalFilters({ message: 'x', id: undefined })).state).toEqual(
      audits.where({ message: 'x' }).state,
    );
    expect(() =>
      Reflect.apply(audits.with, audits, [optionalFilters({ title: undefined })]),
    ).toThrow(expect.objectContaining({ code: 'ORM.FIELD_UNKNOWN' }));
  });

  it('filters a variant on the fields of its base model and its own', () => {
    const users = new Collection(
      {
        runtime: createMockRuntime(),
        context: { ...getTestContext(), contract: buildStiPolyContract() },
      },
      'User',
      { namespaceId: 'public' },
    );
    const admins = users.variant('admin' as never);
    expect(Reflect.apply(admins.with, admins, [optionalFilters({ name: 'a' })]).state).toEqual(
      Reflect.apply(admins.where, admins, [{ name: 'a' }]).state,
    );
    expect(Reflect.apply(admins.with, admins, [optionalFilters({ role: 'owner' })]).state).toEqual(
      Reflect.apply(admins.where, admins, [{ role: 'owner' }]).state,
    );
    expect(() => Reflect.apply(admins.with, admins, [optionalFilters({ plan: 'free' })])).toThrow(
      expect.objectContaining({
        code: 'ORM.FIELD_UNKNOWN',
        message: 'Model "Admin" has no field "plan"',
      }),
    );
  });

  describe('on a collection narrowed to a variant', () => {
    const contract = new PostgresContractSerializer().deserializeContract<PolyContract>(
      polyContractJson,
    );
    const tasks = new Collection(
      { runtime: createMockRuntime(), context: buildTestContextFromContract(contract) },
      'Task',
      { namespaceId: 'public' },
    );
    const bugs = tasks.variant('bug');
    const features = tasks.variant('feature');

    it('filters on a field of the variant, in the base table or in its own table', () => {
      expect({
        bug: bugs.with(optionalFilters({ severity: 'high', title: undefined })).state,
        feature: features.with(optionalFilters({ priority: 3, title: 'Export' })).state,
      }).toEqual({
        bug: bugs.where({ severity: 'high' }).state,
        feature: features.where({ priority: 3, title: 'Export' }).state,
      });
    });

    it.each([
      ['a field of another variant, naming the variant', bugs, 'Bug'],
      ["a variant's field before variant()", tasks, 'Task'],
    ])('refuses %s', (_, collection, model) => {
      expect(() =>
        Reflect.apply(collection.with, collection, [optionalFilters({ priority: undefined })]),
      ).toThrow(
        expect.objectContaining({
          code: 'ORM.FIELD_UNKNOWN',
          message: `Model "${model}" has no field "priority"`,
          why: `optionalFilters adds a filter for each key of the object it is given, so every key must be a field of ${model}. An object taken whole from a request has the keys its caller chose.`,
          meta: { model, field: 'priority', method: 'optionalFilters' },
        }),
      );
    });
  });

  it('accepts a collection from another copy of the package, recognised by its shape', () => {
    const { db } = createChainingOrm();
    const filtered = db.Post.where({ title: 'a' });
    const where = vi.fn(() => filtered);
    const { ctx, modelName, namespaceId } = db.Post;
    const otherCopy = { ctx, modelName, namespaceId, where };
    expect(
      Reflect.apply(optionalFilters({ title: 'a', views: undefined }), undefined, [otherCopy]),
    ).toBe(filtered);
    expect(where.mock.calls).toEqual([[{ title: 'a' }]]);
  });

  it('refuses to be used in where, and points to with', () => {
    const { db } = createChainingOrm();
    expect(() => Reflect.apply(db.Post.where, db.Post, [optionalFilters({ title: 'a' })])).toThrow(
      notACollection,
    );
  });

  it('refuses to be used in first, and points to with', async () => {
    const { db } = createChainingOrm();
    await expect(
      Reflect.apply(db.Post.first, db.Post, [optionalFilters({ title: 'a' })]),
    ).rejects.toThrow(notACollection);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an array', [{ title: 'a' }]],
    ['a string', 'a'],
  ])('refuses %s', (given, values) => {
    expect(() => Reflect.apply(optionalFilters, undefined, [values])).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `Cannot build optionalFilters: it was given ${given}, not an object of filter values`,
        meta: expect.objectContaining({ method: 'optionalFilters', problem: 'not-a-filter' }),
      }),
    );
  });
});
