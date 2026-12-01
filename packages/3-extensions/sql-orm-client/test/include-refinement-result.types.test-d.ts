import { expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { CollectionRowOf, RowType, TypeState } from '../src/collection-types';
import { all } from '../src/filters';
import type { Contract as OtherContract } from './fixtures/soft-delete/generated/contract';
import type { TestContract } from './helpers';

declare const posts: Collection<TestContract, 'Post'>;
declare const users: Collection<TestContract, 'User'>;
declare const otherPosts: Collection<OtherContract, 'Post'>;
declare const relationName: 'author' | 'comments';

const projectedUser = users.select('email');
declare const statelessUser: Omit<typeof projectedUser, 'state'>;
declare const malformedUser: Omit<typeof projectedUser, 'state'> & {
  readonly state: { readonly filters: []; readonly includes: [] };
};
declare const stateCarrier: Pick<
  typeof projectedUser,
  'ctx' | 'modelName' | 'namespaceId' | 'state' | typeof RowType | typeof TypeState
>;

test('nested refinements retain exact projected rows without comparing collection methods', () => {
  const query = posts
    .select('id')
    .include('author', (author) =>
      author
        .select('id')
        .include('posts', (relatedPosts) =>
          relatedPosts
            .select('id')
            .include('author', (relatedAuthor) =>
              relatedAuthor
                .select('id')
                .include('posts', (latestPosts) =>
                  latestPosts
                    .select('title')
                    .include('author', (latestAuthor) => latestAuthor.select('email')),
                ),
            ),
        ),
    );
  expectTypeOf<CollectionRowOf<typeof query>>().toEqualTypeOf<{
    id: number;
    author: {
      id: number;
      posts: {
        id: number;
        author: {
          id: number;
          posts: { title: string; author: { email: string } | null }[];
        } | null;
      }[];
    } | null;
  }>();
});

test('refinement results retain model and contract identity', () => {
  // @ts-expect-error a relation to User cannot return a Post collection
  posts.include('author', () => posts.select('id'));
  // @ts-expect-error a same-named model from another contract is not the related collection
  users.include('posts', () => otherPosts.select('id'));
  // @ts-expect-error a callback parameter cannot change the relation's model
  posts.include('author', (_author: Pick<typeof posts, 'modelName'>) => users.select('id'));
});

test('refinement results require complete runtime state without requiring collection methods', () => {
  // @ts-expect-error the runtime consumes the returned collection state
  posts.include('author', () => statelessUser);
  // @ts-expect-error filters and includes omit the table scope and paging state
  posts.include('author', () => malformedUser);
  const query = posts.select('id').include('author', () => stateCarrier);
  expectTypeOf<CollectionRowOf<typeof query>>().not.toBeAny();
  expectTypeOf<CollectionRowOf<typeof query>>().toEqualTypeOf<{
    id: number;
    author: { email: string } | null;
  }>();
});

test('cursor pagination retains nested refinement rows through loop control flow', async () => {
  let cursor: number | null = null;
  for (;;) {
    const after: number | null = cursor;
    const rows = await posts
      .select('id')
      .include('author', (author) =>
        author.select('email').include('posts', (relatedPosts) => relatedPosts.select('title')),
      )
      .where(after === null ? () => all() : (post) => post.id.gt(after))
      .orderBy((post) => post.id.asc())
      .limit(100)
      .all()
      .toArray();
    expectTypeOf(rows).not.toBeAny();
    expectTypeOf(rows).toEqualTypeOf<
      { id: number; author: { email: string; posts: { title: string }[] } | null }[]
    >();
    if (rows.length === 0) break;
    cursor = rows.at(-1)!.id;
    if (rows.length < 100) break;
  }
});

test('an explicitly typed refinement retains the selected child row', () => {
  const selectUserId = (author: Pick<typeof users, 'select' | 'modelName' | typeof RowType>) =>
    author.select('id');
  const query = posts.select('id').include('author', selectUserId);
  expectTypeOf<CollectionRowOf<typeof query>>().toEqualTypeOf<{
    id: number;
    author: { id: number } | null;
  }>();
});

test('a refinement cannot narrow a dynamic relation to one possible model', () => {
  posts.include(relationName, (related) => {
    expectTypeOf(related.modelName).toEqualTypeOf<'User' | 'Comment'>();
    return related.select('id');
  });
  // @ts-expect-error a dynamic relation can target Comment, which has no email
  posts.include(relationName, (related) => related.select('email'));
  // @ts-expect-error a callback for User alone cannot accept the possible Comment target
  posts.include(relationName, (_related: Pick<typeof users, 'modelName'>) => users.select('id'));
});

test('refinements cannot return terminal results or plain row shapes', () => {
  // @ts-expect-error a refinement describes a collection instead of executing it
  posts.include('author', (author) => author.select('id').all());
  // @ts-expect-error an asynchronous terminal result is not a collection
  posts.include('author', (author) => author.select('id').first());
  // @ts-expect-error the result must carry collection state, model and contract witnesses
  posts.include('author', () => ({ id: 1 }));
  users.include('posts', (relatedPosts) => {
    // @ts-expect-error required-row updates are terminals, not include refinements
    relatedPosts.where({ id: 1 }).updateOrThrow({ title: 'x' });
    // @ts-expect-error required-row deletes are terminals, not include refinements
    relatedPosts.where({ id: 1 }).deleteOrThrow();
    return relatedPosts;
  });
});
