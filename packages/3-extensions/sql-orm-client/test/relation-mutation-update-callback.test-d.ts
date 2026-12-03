import { describe, expectTypeOf, test } from 'vitest';
import type {
  ModelCallbackTools,
  MutationUpdateInput,
  RelationMutationUpdateAll,
  RelationMutationUpdateFirst,
  VariantAwareModelAccessor,
} from '../src/types';
import type { Contract } from './fixtures/generated/contract';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';

type MutatorOf<Input, Relation extends keyof Input> = Parameters<
  Extract<Input[Relation], (mutator: never) => unknown>
>[0];
type UserUpdate = MutationUpdateInput<Contract, 'User'>;

declare const posts: MutatorOf<UserUpdate, 'posts'>;
declare const profile: MutatorOf<UserUpdate, 'profile'>;
declare const tags: MutatorOf<UserUpdate, 'tags'>;
declare const inviter: MutatorOf<UserUpdate, 'invitedBy'>;
declare const author: MutatorOf<MutationUpdateInput<Contract, 'Post'>, 'author'>;
declare const tasks: MutatorOf<MutationUpdateInput<PolyContract, 'Project'>, 'tasks'>;
declare const task: MutatorOf<MutationUpdateInput<PolyContract, 'TaskComment'>, 'task'>;

describe('updateFirst and updateAll with a callback in a relation callback', () => {
  test('the callback receives the related model and the tools', () => {
    posts.updateAll((post, tools) => {
      expectTypeOf(post).toEqualTypeOf<
        VariantAwareModelAccessor<Contract, 'Post', undefined, 'public'>
      >();
      expectTypeOf(tools).toEqualTypeOf<ModelCallbackTools<Contract, 'Post', 'public'>>();
      return {};
    });
  });

  test('updateAll on a one-to-many relation takes a plain value, a column of the same codec and raw SQL with the field codec', () => {
    expectTypeOf(
      posts.where({ title: 'Draft' }).updateAll((post, { fns }) => ({
        title: 'Draft',
        id: post.views,
        views: fns.raw`${post.userId} + 1`.returns('pg/int4@1'),
      })),
    ).toEqualTypeOf<RelationMutationUpdateAll<Contract, 'Post', 'public'>>();
  });

  test('updateFirst on a one-to-many relation after where takes a callback', () => {
    expectTypeOf(
      posts.where({ id: 1 }).updateFirst((post) => ({ views: post.userId })),
    ).toEqualTypeOf<RelationMutationUpdateFirst<Contract, 'Post', 'public'>>();
  });

  test('updateFirst on a one-to-one relation takes a callback', () => {
    profile.updateFirst((p) => {
      expectTypeOf(p.bio.returnType.codecId).toEqualTypeOf<'pg/text@1'>();
      return { bio: p.bio };
    });
  });

  test('updateFirst on a relation the record holds the key for takes a callback', () => {
    author.updateFirst((user) => {
      expectTypeOf(user.email.returnType.codecId).toEqualTypeOf<'pg/text@1'>();
      return { name: user.email };
    });
    inviter.updateFirst((user) => ({ invitedById: user.id }));
  });

  test('updateAll and updateFirst on a many-to-many relation take a callback', () => {
    tags.where({ name: 'Go' }).updateAll((tag) => ({ name: tag.name }));
    tags.where({ name: 'SQL' }).updateFirst((tag) => ({ name: tag.name }));
  });

  test('the callback may return an empty object or have a block body', () => {
    posts.updateAll(() => ({}));
    posts.updateAll((post) => {
      return { title: post.title };
    });
  });
});

describe('a relation update callback refuses', () => {
  test('the parent link set by a plain value in updateAll', () => {
    // @ts-expect-error userId links the posts to the user
    posts.updateAll(() => ({ userId: 2 }));
  });

  test('the parent link set by an expression in updateAll', () => {
    // @ts-expect-error userId links the posts to the user
    posts.updateAll((post) => ({ userId: post.views }));
  });

  test('the parent link set by a plain value in updateFirst', () => {
    // @ts-expect-error userId links the posts to the user
    posts.where({ id: 1 }).updateFirst(() => ({ userId: 2 }));
  });

  test('the parent link set by an expression in updateFirst', () => {
    // @ts-expect-error userId links the posts to the user
    posts.where({ id: 1 }).updateFirst((post) => ({ userId: post.views }));
  });

  test('a column of another codec', () => {
    // @ts-expect-error views is int4, title is text
    posts.updateAll((post) => ({ title: post.views }));
  });

  test('a nullable expression for a non-null field', () => {
    // @ts-expect-error the raw SQL is nullable, views is not
    posts.updateAll((post, { fns }) => ({
      views: fns.raw`${post.views}`.returns({ codecId: 'pg/int4@1', nullable: true }),
    }));
  });

  test('an unknown key', () => {
    // @ts-expect-error nope is not a field of Post
    posts.updateAll((post) => ({ title: post.title, nope: 1 }));
  });

  test('a relation callback in the returned object', () => {
    // @ts-expect-error a nested update takes scalar fields only
    posts.updateAll(() => ({ comments: (c: unknown) => c }));
  });

  test('a mismatched value on a relation the record holds the key for', () => {
    // @ts-expect-error invitedById is int4 and nullable, name is text and not null
    author.updateFirst((user) => ({ name: user.invitedById }));
  });

  test('a function that returns no object on a relation the record holds the key for', () => {
    // @ts-expect-error the callback returns no update values
    author.updateFirst(() => 1);
  });

  test('the discriminator', () => {
    // @ts-expect-error the discriminator cannot be updated
    tasks.updateAll((t) => ({ type: t.type }));
  });

  test('a field of the variant', () => {
    // @ts-expect-error severity is a field of the variant, not of the base model
    tasks.variant('bug').updateAll(() => ({ severity: 'low' }));
  });
});

describe('the callback after variant receives the fields of the variant', () => {
  test('in updateAll without where', () => {
    tasks.variant('feature').updateAll((t) => {
      expectTypeOf(t.priority.returnType.codecId).toEqualTypeOf<'pg/int4@1'>();
      return { title: t.title };
    });
  });

  test('in updateAll after where', () => {
    tasks
      .variant('feature')
      .where({ title: 'Dark mode' })
      .updateAll((t) => {
        expectTypeOf(t.priority.returnType.codecId).toEqualTypeOf<'pg/int4@1'>();
        return { title: t.title };
      });
  });

  test('in updateFirst without where', () => {
    task.variant('feature').updateFirst((t) => {
      expectTypeOf(t.priority.returnType.codecId).toEqualTypeOf<'pg/int4@1'>();
      return { title: t.title };
    });
  });

  test('in updateFirst after where', () => {
    tasks
      .variant('feature')
      .where({ id: 1 })
      .updateFirst((t) => {
        expectTypeOf(t.priority.returnType.codecId).toEqualTypeOf<'pg/int4@1'>();
        return { title: t.title };
      });
  });
});
