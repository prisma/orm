import type {
  ContractWithTypeMaps,
  ExtractCodecTypes,
  TypeMapsPhantomKey,
} from '@internal/sql-contract/types';
import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { Filtered, MutationUpdateInput } from '../src/exports/index';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import type { Contract as SoftDeleteContract } from './fixtures/soft-delete/generated/contract';
import type { TestContract } from './helpers';

type TwoEnumsContract = ContractWithTypeMaps<
  Omit<TestContract, TypeMapsPhantomKey>,
  {
    codecTypes: ExtractCodecTypes<TestContract>;
    fieldInputTypes: { public: { User: { name: 'a' | 'b'; email: 'x' | 'y' } } };
  }
>;

declare const posts: Collection<TestContract, 'Post'>;
declare const tasks: Collection<PolyContract, 'Task'>;
declare const twoEnums: Collection<TwoEnumsContract, 'User'>;
declare const comments: Collection<TestContract, 'Comment'>;
declare const tags: Collection<SoftDeleteContract, 'Tag'>;
declare const textList: Expression<{ codecId: 'pg/text@1'; nullable: false; many: true }>;

const matching = posts.where({ id: 1 });
const objectForm = matching.updateFirst({ title: 'Draft' });

describe('updateFirst with a callback', () => {
  test('gives the callback after variant the fields of the variant', () => {
    tasks
      .where({ id: 1 })
      .variant('feature')
      .updateFirst((t) => {
        expectTypeOf(t.priority.returnType.codecId).toEqualTypeOf<'pg/int4@1'>();
        return {};
      });
  });

  test('returns what the object form returns, after select and include too', () => {
    expectTypeOf(objectForm).not.toBeAny();
    expectTypeOf(
      matching.updateFirst((p, { fns }) => ({
        title: 'Draft',
        userId: p.views,
        views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
      })),
    ).toEqualTypeOf(objectForm);
    const selected = matching.select('id', 'title');
    expectTypeOf(selected.updateFirst((p) => ({ title: p.title }))).toEqualTypeOf(
      selected.updateFirst({ title: 'Draft' }),
    );
    const included = matching.include('author');
    expectTypeOf(included.updateFirst((p) => ({ title: p.title }))).toEqualTypeOf(
      included.updateFirst({ title: 'Draft' }),
    );
  });

  test('takes an empty object and a block body', () => {
    expectTypeOf(matching.updateFirst(() => ({}))).toEqualTypeOf(objectForm);
    expectTypeOf(
      matching.updateFirst((p) => {
        return { title: p.title };
      }),
    ).toEqualTypeOf(objectForm);
  });

  test('takes a relation callback beside a value', () => {
    expectTypeOf(
      matching.updateFirst((p) => ({
        title: p.title,
        comments: (comments) => comments.create([{ id: 1, body: 'First' }]),
      })),
    ).toEqualTypeOf(objectForm);
  });

  test('takes the values of a generic helper typed with MutationUpdateInput', () => {
    const write = <M extends 'Post' | 'User'>(
      collection: Filtered<Collection<TestContract, M>>,
      data: MutationUpdateInput<TestContract, M>,
    ) => collection.updateFirst(data);
    write(matching, { title: 'Draft' });
  });

  test('refuses a column of another codec', () => {
    // @ts-expect-error id is an int4 column, name is text
    twoEnums.where({ id: 1 }).updateFirst((u) => ({ name: u.id }));
  });

  test('refuses a nullable expression for a non-null field', () => {
    // @ts-expect-error invitedById is nullable, id is not
    twoEnums.where({ id: 1 }).updateFirst((u) => ({ id: u.invitedById }));
  });

  test('refuses a column with other values', () => {
    // @ts-expect-error the email values are not name values
    twoEnums.where({ id: 1 }).updateFirst((u) => ({ name: u.email }));
  });

  test('refuses an unknown key alone', () => {
    // @ts-expect-error nope is not a field of Post
    matching.updateFirst(() => ({ nope: 1 }));
  });

  test('refuses an unknown key beside a valid field', () => {
    // @ts-expect-error nope is not a field of Post
    matching.updateFirst((p) => ({ title: p.title, nope: 1 }));
  });

  test('refuses an unknown key beside a relation callback', () => {
    // @ts-expect-error nope is not a field of Post
    matching.updateFirst(() => ({ comments: (c) => c.create([{ id: 1, body: 'x' }]), nope: 1 }));
  });

  test('refuses a relation value that is not a callback', () => {
    // @ts-expect-error comments takes a mutator callback
    matching.updateFirst(() => ({ comments: 1 }));
  });
});

describe('updateFirst with a callback on a model without relations', () => {
  const comment = comments.where({ id: 1 });

  test('returns what the object form returns', () => {
    expectTypeOf(comment.updateFirst((c) => ({ body: c.body }))).toEqualTypeOf(
      comment.updateFirst({ body: 'Hi' }),
    );
  });

  test('refuses an unknown key', () => {
    // @ts-expect-error nope is not a field of Comment
    comment.updateFirst(() => ({ nope: 1 }));
  });

  test('refuses a wrong plain value', () => {
    // @ts-expect-error body takes a string
    comment.updateFirst(() => ({ body: 1 }));
  });

  test('refuses a column of another codec', () => {
    // @ts-expect-error postId is an int4 column, body is text
    comment.updateFirst((c) => ({ body: c.postId }));
  });

  test('refuses a callback that returns no object', () => {
    // @ts-expect-error the callback returns a number
    comment.updateFirst(() => 5);
  });
});

describe('updateFirst with a callback and list expressions', () => {
  test('refuses a list expression for a scalar field', () => {
    // @ts-expect-error title is not a list field
    matching.updateFirst(() => ({ title: textList }));
  });

  test('takes a plain array, another list field and a list expression for a list field', () => {
    const tag = tags.where({ id: 1 });
    expectTypeOf(tag.updateFirst((t) => ({ labels: ['a'], notes: t.labels }))).toEqualTypeOf(
      tag.updateFirst({ labels: ['a'] }),
    );
    expectTypeOf(tag.updateFirst(() => ({ labels: textList }))).toEqualTypeOf(
      tag.updateFirst({ labels: ['a'] }),
    );
  });
});
