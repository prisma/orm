import type { NamespaceId } from '@internal/contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { expectTypeOf, test } from 'vitest';
import type { CollectionRowOf, CollectionTypeStateOf, RowType } from '../src/collection-types';
import { orm } from '../src/orm';
import { createMockRuntime, type TestContract } from './helpers';

type PublicNamespace = TestContract['domain']['namespaces']['public'];
type PublicModels = PublicNamespace['models'];
type CrossNamespaceContract = Omit<TestContract, 'domain'> & {
  readonly domain: Omit<TestContract['domain'], 'namespaces'> & {
    readonly namespaces: {
      readonly public: Omit<PublicNamespace, 'models'> & {
        readonly models: Omit<PublicModels, 'Post'> & {
          readonly Post: Omit<PublicModels['Post'], 'relations'> & {
            readonly relations: Omit<PublicModels['Post']['relations'], 'author'> & {
              readonly author: Omit<PublicModels['Post']['relations']['author'], 'to'> & {
                readonly to: {
                  readonly namespace: 'shadow' & NamespaceId;
                  readonly model: 'User';
                };
              };
            };
          };
        };
      };
      readonly shadow: { readonly models: { readonly User: PublicModels['User'] } };
    };
  };
};

declare const context: ExecutionContext<CrossNamespaceContract>;
const db = orm({ runtime: createMockRuntime(), context });

const publicSummary = db.public.User.fragment((users) => users.select('email'));
const shadowSummary = db.shadow.User.fragment((users) => users.select('email'));
const genericSummary = <
  Rows extends Pick<typeof db.shadow.User, 'select' | 'modelName' | typeof RowType>,
>(
  rows: Rows,
) => rows.select('email');

test('refinement state follows the relation target namespace through generic projections', () => {
  const query = db.public.Post.select('id').include('author', (author) => {
    expectTypeOf<CollectionTypeStateOf<typeof author>['nsId']>().toEqualTypeOf<'shadow'>();
    expectTypeOf(author.namespaceId).toEqualTypeOf<'shadow'>();
    expectTypeOf(author.with(shadowSummary)).toEqualTypeOf<ReturnType<typeof shadowSummary>>();
    return author.with(genericSummary);
  });
  expectTypeOf<CollectionRowOf<typeof query>>().not.toBeAny();
  expectTypeOf<CollectionRowOf<typeof query>>().toEqualTypeOf<{
    id: number;
    author: CollectionRowOf<ReturnType<typeof genericSummary>> | null;
  }>();
  expectTypeOf<
    keyof NonNullable<CollectionRowOf<typeof query>['author']>
  >().toEqualTypeOf<'email'>();
});

test('a same-named model fragment from another namespace is not a refinement', () => {
  // @ts-expect-error returning public.User cannot refine a relation targeting shadow.User
  db.public.Post.include('author', () => db.public.User.select('email'));
  // @ts-expect-error a callback parameter cannot change the relation's target namespace
  db.public.Post.include('author', (_author: Pick<typeof db.public.User, 'namespaceId'>) =>
    db.shadow.User.select('email'),
  );
  db.public.Post.include('author', (author) => {
    // @ts-expect-error public.User and shadow.User are different collection identities
    author.with(publicSummary);
    return author.select('id');
  });
});

test('ordinary same-namespace refinements retain their explicit namespace', () => {
  const query = db.public.User.select('id').include('posts', (posts) => {
    expectTypeOf<CollectionTypeStateOf<typeof posts>['nsId']>().toEqualTypeOf<'public'>();
    return posts.select('title');
  });
  expectTypeOf<CollectionRowOf<typeof query>>().toEqualTypeOf<{
    id: number;
    posts: { title: string }[];
  }>();
});
