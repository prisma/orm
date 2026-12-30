import { expectTypeOf, test } from 'vitest';
import type { HasExecutionCreateDefault } from '../src/exports/types';

type ContractWithDefaults = {
  readonly execution: {
    readonly mutations: {
      readonly defaults: readonly [
        {
          readonly ref: {
            readonly entry: 'user';
            readonly field: 'id';
            readonly namespace: 'public';
          };
          readonly onCreate: { readonly kind: 'generator'; readonly id: 'uuidv4' };
        },
        {
          readonly ref: {
            readonly entry: 'user';
            readonly field: 'updatedAt';
            readonly namespace: 'public';
          };
          readonly onUpdate: { readonly kind: 'generator'; readonly id: 'now' };
        },
        {
          readonly ref: {
            readonly entry: 'post';
            readonly field: 'id';
            readonly namespace: 'blog';
          };
          readonly onCreate: { readonly kind: 'generator'; readonly id: 'uuidv4' };
        },
        {
          readonly ref: {
            readonly entry: 'post';
            readonly field: 'slug';
            readonly namespace: 'blog';
          };
          readonly onCreate: { readonly kind: 'generator'; readonly id: 'cuid2' };
          readonly onUpdate: { readonly kind: 'generator'; readonly id: 'cuid2' };
        },
      ];
    };
  };
};

test('a column with an onCreate default has a create default', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'public', 'user', 'id'>
  >().toEqualTypeOf<true>();
});

test('a column with only an onUpdate default has no create default', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'public', 'user', 'updatedAt'>
  >().toEqualTypeOf<false>();
});

test('a column with no default entry has no create default', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'public', 'user', 'email'>
  >().toEqualTypeOf<false>();
});

test('a default on a column of the same name in another table does not count', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'public', 'comment', 'id'>
  >().toEqualTypeOf<false>();
});

test('a default in another namespace does not count', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'public', 'post', 'id'>
  >().toEqualTypeOf<false>();
});

test('with no namespace, a default in any namespace counts', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, never, 'post', 'id'>
  >().toEqualTypeOf<true>();
});

test('a table with several default entries finds each column', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'blog', 'post', 'slug'>
  >().toEqualTypeOf<true>();
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'blog', 'post', 'id'>
  >().toEqualTypeOf<true>();
});

test('a contract without execution defaults has no create defaults', () => {
  expectTypeOf<
    HasExecutionCreateDefault<{ readonly execution?: undefined }, 'public', 'user', 'id'>
  >().toEqualTypeOf<false>();
});

test('a table and column whose names join to the same path as a defaulted column do not count', () => {
  type ContractWithSlashes = {
    readonly execution: {
      readonly mutations: {
        readonly defaults: readonly [
          {
            readonly ref: {
              readonly entry: 'a/b';
              readonly field: 'c';
              readonly namespace: 'public';
            };
            readonly onCreate: { readonly kind: 'generator'; readonly id: 'uuidv4' };
          },
        ];
      };
    };
  };
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithSlashes, 'public', 'a/b', 'c'>
  >().toEqualTypeOf<true>();
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithSlashes, 'public', 'a', 'b/c'>
  >().toEqualTypeOf<false>();
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithSlashes, never, 'a', 'b/c'>
  >().toEqualTypeOf<false>();
});

test('a table name that is not a literal has no create default', () => {
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, 'public', string, 'id'>
  >().toEqualTypeOf<false>();
  expectTypeOf<
    HasExecutionCreateDefault<ContractWithDefaults, never, string, 'id'>
  >().toEqualTypeOf<false>();
});
