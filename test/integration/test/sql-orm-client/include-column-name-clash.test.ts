import { int4Column, jsonbColumn, textColumn } from '@internal/adapter-postgres/column-types';
import postgresAdapter from '@internal/adapter-postgres/runtime';
import type { Contract } from '@internal/contract/types';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import type { SqlStorage } from '@internal/sql-contract/types';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { authorSqlContractFromPsl } from '../scalar-lists/psl-list-authoring';
import { type IncludeStrategy, includeStrategies, withIncludeStrategy } from './helpers';
import { timeouts, withPushedContractRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const longRelation =
  'theUserWhoReviewedThisPostBeforeItWasPublishedOnTheCompanyWebsiteLastYear' as const;

const UserBase = model('User', {
  fields: {
    id: field.column(int4Column).id(),
    name: field.column(textColumn),
    legacy: field.column(jsonbColumn).column('posts'),
  },
}).sql({ table: 'clash_users' });

const Post = model('Post', {
  fields: {
    id: field.column(int4Column).id(),
    title: field.column(textColumn),
    authorId: field.column(int4Column).column('author'),
    reviewerId: field.column(int4Column).column('reviewer_id'),
    editorId: field.column(int4Column).column('Editor'),
  },
  relations: {
    author: rel.belongsTo(UserBase, { from: 'authorId', to: 'id' }),
    author_2: rel.belongsTo(UserBase, { from: 'reviewerId', to: 'id' }),
    editor: rel.belongsTo(UserBase, { from: 'editorId', to: 'id' }),
    [longRelation]: rel.belongsTo(UserBase, { from: 'reviewerId', to: 'id' }),
  },
}).sql({ table: 'clash_posts' });

const User = UserBase.relations({
  posts: rel.hasMany(() => Post, { by: 'authorId' }),
}).sql({ table: 'clash_users' });

const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: { User, Post },
});

const stack = createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter });

async function withPosts(
  strategy: IncludeStrategy,
  fn: (collections: {
    users: Collection<typeof contract, 'User'>;
    posts: Collection<typeof contract, 'Post'>;
  }) => Promise<void>,
): Promise<void> {
  const context = createExecutionContext({
    contract: withIncludeStrategy(contract, strategy),
    stack,
  });
  await withPushedContractRuntime(contract, async (runtime) => {
    await runtime.query(
      `insert into clash_users (id, name, posts) values (1, 'Ada', '{"old": 1}'), (2, 'Bea', '[]')`,
    );
    await runtime.query(
      `insert into clash_posts (id, title, author, reviewer_id, "Editor") values (10, 'A', 1, 2, 2), (11, 'B', 1, 2, 1)`,
    );
    await fn({
      users: new Collection({ runtime, context }, 'User', { namespaceId: 'public' }),
      posts: new Collection({ runtime, context }, 'Post', { namespaceId: 'public' }),
    });
  });
}

const variantSchema = `
model Person {
  id   Int    @id
  name String

  tasks Task[] @relation("Owner")

  @@map("clash_people")
}

model Task {
  id      Int    @id
  title   String
  type    String
  ownerId Int    @map("owner")
  summary String @map("reviewer")
  sponsorId Int  @map("sponsor_id")

  owner Person @relation("Owner", fields: [ownerId], references: [id])
  clash_features__priority Person @relation("Sponsor", fields: [sponsorId], references: [id])

  @@discriminator(type)
  @@map("clash_tasks")
}

model Feature {
  priority   Int
  assigneeId Int @map("assignee")
  reviewerId Int @map("reviewer_id")

  assignee Person @relation("Assignee", fields: [assigneeId], references: [id])
  reviewer Person @relation("Reviewer", fields: [reviewerId], references: [id])

  @@base(Task, "feature")
  @@map("clash_features")
}
`;

interface UntypedCollection {
  variant(value: string): UntypedCollection;
  select(...fields: string[]): UntypedCollection;
  where(criterion: object): UntypedCollection;
  include(
    relation: string,
    refine?: (related: UntypedCollection) => UntypedCollection,
  ): UntypedCollection;
  all(): PromiseLike<unknown[]>;
  create(data: object): Promise<unknown>;
  updateFirst(data: object): Promise<unknown>;
}

async function withTasks(
  strategy: IncludeStrategy,
  fn: (tasks: UntypedCollection, people: UntypedCollection) => Promise<void>,
): Promise<void> {
  const authored = await authorSqlContractFromPsl(variantSchema);
  expect(authored.diagnostics).toEqual([]);
  const variantContract = authored.contract!;
  const context = createExecutionContext<Contract<SqlStorage>>({
    contract: withIncludeStrategy(variantContract, strategy),
    stack,
  });
  await withPushedContractRuntime(variantContract, async (runtime: PgIntegrationRuntime) => {
    await runtime.query(
      `insert into clash_people (id, name) values (1, 'Ada'), (2, 'Bea'), (3, 'Cy')`,
    );
    await runtime.query(
      `insert into clash_tasks (id, title, type, owner, reviewer, sponsor_id) values (1, 'Dark mode', 'feature', 1, 'nice', 2)`,
    );
    await runtime.query(
      'insert into clash_features (id, priority, assignee, reviewer_id) values (1, 7, 2, 3)',
    );
    const tasks: unknown = new Collection({ runtime, context }, 'Task', { namespaceId: 'public' });
    const people: unknown = new Collection({ runtime, context }, 'Person', {
      namespaceId: 'public',
    });
    await fn(tasks as UntypedCollection, people as UntypedCollection);
  });
}

describe.each(includeStrategies)('includes named like a column of the table (%s)', (strategy) => {
  it(
    'a read returns the column in its field and the related rows under the relation',
    async () => {
      await withPosts(strategy, async ({ users, posts }) => {
        const post = posts.where({ id: 10 });
        const user = users.where({ id: 1 });

        expect({
          toOne: await post
            .select('id', 'authorId')
            .include('author', (author) => author.select('name'))
            .all(),
          withoutSelect: await post.include('author').first(),
          fieldNotSelected: await post
            .select('title')
            .include('author', (author) => author.select('name'))
            .all(),
          distinct: await posts
            .select('authorId')
            .distinct('authorId')
            .orderBy((row) => row.id.asc())
            .include('author', (author) => author.select('name'))
            .all(),
          toMany: await user
            .select('legacy')
            .include('posts', (related) => related.select('title').orderBy((row) => row.id.asc()))
            .all(),
          count: await user
            .select('legacy')
            .include('posts', (related) => related.count())
            .all(),
          combine: await user
            .select('legacy')
            .include('posts', (related) =>
              related.combine({
                total: related.count(),
                first: related
                  .select('title')
                  .orderBy((row) => row.id.asc())
                  .limit(1),
              }),
            )
            .all(),
        }).toEqual({
          toOne: [{ id: 10, authorId: 1, author: { name: 'Ada' } }],
          withoutSelect: {
            id: 10,
            title: 'A',
            authorId: 1,
            reviewerId: 2,
            editorId: 2,
            author: { id: 1, name: 'Ada', legacy: { old: 1 } },
          },
          fieldNotSelected: [{ title: 'A', author: { name: 'Ada' } }],
          distinct: [{ authorId: 1, author: { name: 'Ada' } }],
          toMany: [{ legacy: { old: 1 }, posts: [{ title: 'A' }, { title: 'B' }] }],
          count: [{ legacy: { old: 1 }, posts: 2 }],
          combine: [{ legacy: { old: 1 }, posts: { total: 2, first: [{ title: 'A' }] } }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a nested include returns the column in its field and the related row under the relation',
    async () => {
      await withPosts(strategy, async ({ users }) => {
        const user = users.where({ id: 1 }).select('name');

        expect({
          nested: await user
            .include('posts', (related) =>
              related
                .select('id', 'authorId')
                .orderBy((row) => row.id.asc())
                .include('author', (author) => author.select('name')),
            )
            .all(),
          fieldNotSelected: await user
            .include('posts', (related) =>
              related
                .select('title')
                .orderBy((row) => row.id.asc())
                .include('author', (author) => author.select('name')),
            )
            .all(),
          distinct: await user
            .include('posts', (related) =>
              related
                .select('authorId')
                .distinct('authorId')
                .include('author', (author) => author.select('name', 'legacy')),
            )
            .all(),
        }).toEqual({
          nested: [
            {
              name: 'Ada',
              posts: [
                { id: 10, authorId: 1, author: { name: 'Ada' } },
                { id: 11, authorId: 1, author: { name: 'Ada' } },
              ],
            },
          ],
          fieldNotSelected: [
            {
              name: 'Ada',
              posts: [
                { title: 'A', author: { name: 'Ada' } },
                { title: 'B', author: { name: 'Ada' } },
              ],
            },
          ],
          distinct: [
            {
              name: 'Ada',
              posts: [{ authorId: 1, author: { name: 'Ada', legacy: { old: 1 } } }],
            },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'includes stay apart from a relation with a numbered name, a column that differs in case, and a name over 63 bytes',
    async () => {
      await withPosts(strategy, async ({ users, posts }) => {
        const post = posts.where({ id: 10 }).select('authorId', 'editorId');

        expect({
          topLevel: [
            await post
              .include('author', (user) => user.select('name'))
              .include('author_2', (user) => user.select('name'))
              .include('editor', (user) => user.select('name'))
              .include(longRelation, (user) => user.select('name'))
              .first(),
            await post
              .include('author_2', (user) => user.select('name'))
              .include('author', (user) => user.select('name'))
              .first(),
          ],
          nested: await users
            .where({ id: 1 })
            .select('id')
            .include('posts', (related) =>
              related
                .select('authorId')
                .where({ id: 10 })
                .include('author_2', (user) => user.select('name'))
                .include('author', (user) => user.select('name'))
                .include(longRelation, (user) => user.select('name')),
            )
            .first(),
        }).toEqual({
          topLevel: [
            {
              authorId: 1,
              editorId: 2,
              author: { name: 'Ada' },
              author_2: { name: 'Bea' },
              editor: { name: 'Bea' },
              [longRelation]: { name: 'Bea' },
            },
            { authorId: 1, editorId: 2, author: { name: 'Ada' }, author_2: { name: 'Bea' } },
          ],
          nested: {
            id: 1,
            posts: [
              {
                authorId: 1,
                author: { name: 'Ada' },
                author_2: { name: 'Bea' },
                [longRelation]: { name: 'Bea' },
              },
            ],
          },
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a write returns the column in its field and the related row under the relation',
    async () => {
      await withPosts(strategy, async ({ users, posts }) => {
        const returned = posts
          .select('id', 'authorId')
          .include('author', (author) => author.select('name'));

        expect({
          created: await returned.create({
            id: 12,
            title: 'C',
            authorId: 2,
            reviewerId: 1,
            editorId: 1,
          }),
          createdWithRelatedRow: await returned.create({
            id: 13,
            title: 'D',
            reviewerId: 1,
            editorId: 1,
            author: (author) => author.create({ id: 3, name: 'Cy', legacy: {} }),
          }),
          updated: await returned.where({ id: 12 }).updateFirst({ authorId: 1 }),
          deleted: await returned.where({ id: 12 }).deleteFirst(),
          updatedWithToMany: await users
            .where({ id: 2 })
            .select('legacy')
            .include('posts', (related) => related.select('id'))
            .updateFirst({ name: 'Beatrice' }),
        }).toEqual({
          created: { id: 12, authorId: 2, author: { name: 'Bea' } },
          createdWithRelatedRow: { id: 13, authorId: 3, author: { name: 'Cy' } },
          updated: { id: 12, authorId: 1, author: { name: 'Ada' } },
          deleted: { id: 12, authorId: 1, author: { name: 'Ada' } },
          updatedWithToMany: { legacy: [], posts: [] },
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a variant stored in its own table includes relations named like a column of either table',
    async () => {
      await withTasks(strategy, async (tasks) => {
        const withRelations = (features: UntypedCollection) =>
          features
            .select('title', 'ownerId', 'summary', 'assigneeId', 'reviewerId')
            .include('owner', (person) => person.select('name'))
            .include('assignee', (person) => person.select('name'))
            .include('reviewer', (person) => person.select('name'));
        const feature = {
          title: 'Dark mode',
          ownerId: 1,
          summary: 'nice',
          assigneeId: 2,
          reviewerId: 3,
          owner: { name: 'Ada' },
          assignee: { name: 'Bea' },
          reviewer: { name: 'Cy' },
        };
        const features = tasks.variant('feature');

        expect({
          read: await withRelations(features).all(),
          includeBeforeVariant: await tasks
            .select('id', 'ownerId')
            .include('owner', (person) => person.select('name'))
            .variant('feature')
            .all(),
          updated: await withRelations(features.where({ id: 1 })).updateFirst({ title: 'Dark' }),
          created: await withRelations(features).create({
            id: 2,
            title: 'Export',
            ownerId: 1,
            summary: 'nice',
            sponsorId: 2,
            priority: 1,
            assigneeId: 2,
            reviewerId: 3,
          }),
        }).toEqual({
          read: [feature],
          includeBeforeVariant: [{ id: 1, ownerId: 1, owner: { name: 'Ada' } }],
          updated: { ...feature, title: 'Dark' },
          created: { ...feature, title: 'Export' },
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a variant includes a relation named like the label of its own table column, at the top level and below another include',
    async () => {
      await withTasks(strategy, async (tasks, people) => {
        const featuresOf = (related: UntypedCollection) =>
          related
            .variant('feature')
            .select('ownerId', 'summary', 'priority')
            .include('owner', (person) => person.select('name'))
            .include('reviewer', (person) => person.select('name'))
            .include('clash_features__priority', (person) => person.select('name'));
        const feature = {
          ownerId: 1,
          summary: 'nice',
          priority: 7,
          owner: { name: 'Ada' },
          reviewer: { name: 'Cy' },
          clash_features__priority: { name: 'Bea' },
        };

        expect(await featuresOf(tasks).all()).toEqual([feature]);
        expect(
          await people.where({ id: 1 }).select('name').include('tasks', featuresOf).all(),
        ).toEqual([{ name: 'Ada', tasks: [feature] }]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
