import type {
  ContractWithTypeMaps,
  ExtractCodecTypes,
  TypeMapsPhantomKey,
} from '@internal/sql-contract/types';
import { websearchToTsquery } from '@internal/target-postgres/full-text';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { ScalarUpdateValues } from '../src/exports/index';
import type { ModelCallbackTools, VariantAwareModelAccessor } from '../src/types';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import type { TestContract } from './helpers';

type UserValuesContract<NameMembers, EmailMembers> = ContractWithTypeMaps<
  Omit<TestContract, TypeMapsPhantomKey>,
  {
    codecTypes: ExtractCodecTypes<TestContract>;
    fieldInputTypes: { public: { User: { name: NameMembers; email: EmailMembers } } };
  }
>;

declare const posts: Collection<TestContract, 'Post'>;
declare const users: Collection<TestContract, 'User'>;
declare const tasks: Collection<PolyContract, 'Task'>;
declare const twoEnums: Collection<UserValuesContract<'a' | 'b', 'x' | 'y'>, 'User'>;
declare const lists: Collection<UserValuesContract<string[], string>, 'User'>;
declare const subset: Collection<UserValuesContract<'a' | 'b' | 'c', 'a' | 'b'>, 'User'>;

const matching = posts.where({ id: 1 });

describe('updateAll with a callback', () => {
  test('types the model and the tools', () => {
    matching.updateAll((model, tools) => {
      expectTypeOf(model).toEqualTypeOf<
        VariantAwareModelAccessor<TestContract, 'Post', undefined, 'public'>
      >();
      expectTypeOf(tools).toEqualTypeOf<ModelCallbackTools<TestContract, 'Post', 'public'>>();
      return {};
    });
  });

  test('takes plain values, columns of the same codec and raw SQL with the field codec', () => {
    expectTypeOf(matching.updateAll(() => ({ title: 'Draft' }))).not.toBeAny();
    expectTypeOf(matching.updateAll((p) => ({ title: p.title }))).not.toBeAny();
    expectTypeOf(
      matching.updateAll((p, { fns }) => ({
        title: 'Draft',
        userId: p.views,
        views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
      })),
    ).not.toBeAny();
  });

  test('takes an empty object and a block body', () => {
    expectTypeOf(matching.updateAll(() => ({}))).not.toBeAny();
    expectTypeOf(
      matching.updateAll((p) => {
        return { title: p.title };
      }),
    ).not.toBeAny();
  });

  test('takes a non-null expression for a nullable field', () => {
    expectTypeOf(users.where({ id: 1 }).updateAll((u) => ({ invitedById: u.id }))).not.toBeAny();
  });

  test('returns the same rows as the object form, includes too', () => {
    const included = matching.include('author');
    expectTypeOf(included.updateAll((p) => ({ title: p.title }))).toEqualTypeOf(
      included.updateAll({ title: 'Draft' }),
    );
    expectTypeOf(matching.updateAll((p) => ({ title: p.title }))).toEqualTypeOf(
      matching.updateAll({ title: 'Draft' }),
    );
  });

  test('takes a column whose values are a subset of the field values', () => {
    expectTypeOf(subset.where({ id: 1 }).updateAll((u) => ({ name: u.email }))).not.toBeAny();
  });

  test('refuses a column of another codec', () => {
    // @ts-expect-error views is an int4 column, title is text
    matching.updateAll((p) => ({ title: p.views }));
  });

  test('refuses a nullable expression for a non-null field', () => {
    // @ts-expect-error invitedById is nullable, id is not
    users.where({ id: 1 }).updateAll((u) => ({ id: u.invitedById }));
    // @ts-expect-error the raw SQL is nullable, views is not
    matching.updateAll((p, { fns }) => ({
      views: fns.raw`${p.views}`.returns({ codecId: 'pg/int4@1', nullable: true }),
    }));
  });

  test('refuses a column with other values', () => {
    // @ts-expect-error the email values are not name values
    twoEnums.where({ id: 1 }).updateAll((u) => ({ name: u.email }));
  });

  test('refuses raw SQL of another codec', () => {
    // @ts-expect-error views is int4, the raw SQL returns text
    matching.updateAll((p, { fns }) => ({ views: fns.raw`${p.title}`.returns('pg/text@1') }));
  });

  test('refuses the count of a relation', () => {
    // @ts-expect-error a relation count is an order, not an expression
    matching.updateAll((p) => ({ views: p.comments.count() }));
  });

  test('refuses a wrong plain value and null for a non-null field', () => {
    // @ts-expect-error views takes a number
    matching.updateAll(() => ({ views: 'many' }));
    // @ts-expect-error title is not nullable
    matching.updateAll(() => ({ title: null }));
  });

  test('refuses an unknown key, alone or beside a valid one', () => {
    // @ts-expect-error nope is not a field of Post
    matching.updateAll(() => ({ nope: 1 }));
    // @ts-expect-error nope is not a field of Post
    matching.updateAll((p) => ({ title: p.title, nope: 1 }));
  });

  test('refuses a relation callback', () => {
    // @ts-expect-error updateAll takes scalar fields only
    matching.updateAll(() => ({ comments: (comments: unknown) => comments }));
  });

  test('refuses the discriminator', () => {
    // @ts-expect-error the discriminator cannot be updated
    tasks.where({ id: 1 }).updateAll((t) => ({ type: t.type }));
  });
});

describe('updateAll with a callback, edge cases', () => {
  test('takes raw SQL for a list column and refuses a copy between a list and a scalar column', () => {
    const listed = lists.where({ id: 1 });
    listed.updateAll((u, { fns }) => ({ name: fns.raw`${u.email}`.returns('pg/text@1') }));
    // @ts-expect-error name is a list column, email is not
    listed.updateAll((u) => ({ name: u.email }));
    // @ts-expect-error email is not a list column, name is
    listed.updateAll((u) => ({ email: u.name }));
  });

  test('gives the callback after variant the fields of the variant, those of its own table too', () => {
    tasks
      .where({ id: 1 })
      .variant('feature')
      .updateAll((t) => {
        expectTypeOf(t.priority.returnType.codecId).toEqualTypeOf<'pg/int4@1'>();
        return { title: t.title, projectId: t.priority };
      });
    tasks
      .where({ id: 1 })
      .variant('feature')
      // @ts-expect-error priority is a field of the variant, not of the base model
      .updateAll(() => ({ priority: 1 }));
  });

  test('refuses a field comparison as a value', () => {
    // @ts-expect-error a comparison is a condition, not a value of views
    matching.updateAll((p) => ({ views: p.views.gt(100) }));
  });

  test('refuses one explicit type argument', () => {
    // @ts-expect-error updateAll takes two type arguments
    matching.updateAll<{ title: string }>(() => ({ title: 'x' }));
  });

  test('refuses a wrong value returned from a block body', () => {
    // @ts-expect-error views is an int4 column, title is text
    matching.updateAll((p) => {
      return { title: p.views };
    });
  });

  test('takes an operation called through fns and refuses it called as a method on a field', () => {
    const q = websearchToTsquery('draft');
    expectTypeOf(
      matching.updateAll((p, { fns }) => ({ title: fns.fullTextHeadline(p.title, q) })),
    ).not.toBeAny();
    // @ts-expect-error the method form of an operation is not an expression yet
    matching.updateAll((p) => ({ title: p.title.fullTextHeadline(q) }));
  });

  test('takes the values of a helper typed with ScalarUpdateValues', () => {
    const draft = (): ScalarUpdateValues<TestContract, 'Post'> => ({ title: 'Draft' });
    expectTypeOf(matching.updateAll(() => draft())).not.toBeAny();
  });
});

describe('updateAndCount with a callback', () => {
  test('resolves to a count', () => {
    expectTypeOf(matching.updateAndCount((p) => ({ title: p.title }))).toEqualTypeOf<
      Promise<number>
    >();
  });

  test('refuses what updateAll refuses', () => {
    // @ts-expect-error views is an int4 column, title is text
    matching.updateAndCount((p) => ({ title: p.views }));
    // @ts-expect-error nope is not a field of Post
    matching.updateAndCount((p) => ({ title: p.title, nope: 1 }));
  });
});
