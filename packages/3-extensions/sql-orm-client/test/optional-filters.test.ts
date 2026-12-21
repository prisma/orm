import { describe, expect, it } from 'vitest';
import { optionalFilters } from '../src/filters';
import { createChainingOrm, PostCollection } from './collection-chaining-fixture';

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
    const { ctx, namespaceId, modelName } = db.Post;
    const where = (filters: object) => filters;
    const received = Reflect.apply(optionalFilters(values), undefined, [
      { ctx, namespaceId, modelName, where },
    ]);
    expect(received).toEqual(
      Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)),
    );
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

  it('reads the values when it is called', () => {
    const { db } = createChainingOrm();
    const values: { title: string | undefined } = { title: undefined };
    const titled = optionalFilters(values);
    values.title = 'a';
    expect(db.Post.with(titled)).toBe(db.Post);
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
