import { createCacheMiddleware } from '@prisma/orm-extension-middleware-cache';
import type { SqlDriver } from '@prisma/orm-family-sql/relational-core/ast';
import { sql } from '@prisma/orm-postgres/builder/runtime';
import type { ClientRuntime, SqlMiddleware } from '@prisma/orm-postgres/family-runtime';
import postgres from '@prisma/orm-postgres/runtime';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { ormClientAggregateUsers } from '../src/orm-client/aggregate-users';
import { collections } from '../src/orm-client/collections';
import { ormClientCreateUser } from '../src/orm-client/create-user';
import { ormClientCreateUserWithAddress } from '../src/orm-client/create-user-with-address';
import { ormClientDeleteUser } from '../src/orm-client/delete-user';
import { ormClientFindSimilarPosts } from '../src/orm-client/find-similar-posts';
import { ormClientFindUserByEmail } from '../src/orm-client/find-user-by-email';
import { ormClientFindUserById } from '../src/orm-client/find-user-by-id';
import { ormClientFindUserByIdCached } from '../src/orm-client/find-user-by-id-cached';
import { ownedBy } from '../src/orm-client/fragments';
import { ormClientGetAdminUsers } from '../src/orm-client/get-admin-users';
import { ormClientGetDashboardUsers } from '../src/orm-client/get-dashboard-users';
import { ormClientGetFeatureRoadmap } from '../src/orm-client/get-feature-roadmap';
import { ormClientGetFilteredPosts } from '../src/orm-client/get-filtered-posts';
import { ormClientGetLatestUserPerKind } from '../src/orm-client/get-latest-user-per-kind';
import { ormClientGetPostFeed } from '../src/orm-client/get-post-feed';
import { ormClientGetRecentPosts } from '../src/orm-client/get-recent-posts';
import { ormClientGetRecentUsers } from '../src/orm-client/get-recent-users';
import { ormClientGetUserBugTriage } from '../src/orm-client/get-user-bug-triage';
import { ormClientGetUserInsights } from '../src/orm-client/get-user-insights';
import { ormClientGetUserKindBreakdown } from '../src/orm-client/get-user-kind-breakdown';
import { ormClientGetUserPosts } from '../src/orm-client/get-user-posts';
import { ormClientGetUserTaskBoard } from '../src/orm-client/get-user-task-board';
import { ormClientGetUsers } from '../src/orm-client/get-users';
import { ormClientGetUsersBackwardCursor } from '../src/orm-client/get-users-backward-cursor';
import { ormClientGetUsersByIdCursor } from '../src/orm-client/get-users-by-id-cursor';
import { ormClientGetUsersCached } from '../src/orm-client/get-users-cached';
import { ormClientSearchPosts } from '../src/orm-client/search-posts';
import { ormClientSearchPostsByEmbedding } from '../src/orm-client/search-posts-by-embedding';
import { ormClientSearchPostsByTitle } from '../src/orm-client/search-posts-by-title';
import { ormClientUpdateUserEmail } from '../src/orm-client/update-user-email';
import { ormClientUpdateUserEmailInvalidatingCache } from '../src/orm-client/update-user-email-invalidating-cache';
import { ormClientUpsertUser } from '../src/orm-client/upsert-user';
import { contract, type DemoOrm, db } from '../src/prisma/db';
import { initTestDatabase } from './utils/control-client';

const context = db.context;
const Priority = db.enums.public.Priority;

async function getRuntime(
  connectionString: string,
): Promise<{ runtime: ClientRuntime; orm: DemoOrm; close: () => Promise<void> }> {
  const client = postgres({
    contract,
    url: connectionString,
    extensions: db.stack.extensions,
    collections,
  });
  const runtime = await client.connect();
  return { runtime, orm: client.orm.public, close: () => client.close() };
}

async function getRuntimeWithMiddleware(
  connectionString: string,
  middleware: readonly SqlMiddleware[],
): Promise<{
  runtime: ClientRuntime;
  orm: DemoOrm;
  driver: SqlDriver<unknown>;
  close: () => Promise<void>;
}> {
  const client = postgres({
    contract,
    url: connectionString,
    middleware,
    extensions: db.stack.extensions,
    collections,
  });
  const runtime = await client.connect();
  const driver = (runtime as unknown as { driver: SqlDriver<unknown> }).driver;
  return { runtime, orm: client.orm.public, driver, close: () => client.close() };
}

const seededUserIds = {
  admin: '00000000-0000-0000-0000-000000000001',
  member: '00000000-0000-0000-0000-000000000002',
  adminTwo: '00000000-0000-0000-0000-000000000003',
  reader: '00000000-0000-0000-0000-000000000004',
} as const;

const seededPostIds = {
  older: '10000000-0000-0000-0000-000000000001',
  newer: '10000000-0000-0000-0000-000000000002',
  memberNote: '10000000-0000-0000-0000-000000000003',
  adminDeepDive: '10000000-0000-0000-0000-000000000004',
  adminZebra: '10000000-0000-0000-0000-000000000005',
} as const;

const embeddingPostIds = {
  reference: '20000000-0000-0000-0000-000000000001',
  similar1: '20000000-0000-0000-0000-000000000002',
  similar2: '20000000-0000-0000-0000-000000000003',
  dissimilar: '20000000-0000-0000-0000-000000000004',
} as const;

interface SeededTaskIds {
  readonly adminBug: string;
  readonly adminFeature: string;
  readonly memberBug: string;
  readonly memberFeature: string;
}

function makeVector(leadingValues: number[]): number[] {
  const vec = new Array<number>(1536).fill(0);
  for (let i = 0; i < leadingValues.length; i++) {
    vec[i] = leadingValues[i]!;
  }
  return vec;
}

async function seedOrmClientData(runtime: ClientRuntime): Promise<void> {
  const db = sql({ context, rawCodecInferer: { inferCodec: () => 'pg/text' } }).public;

  const users = [
    {
      id: seededUserIds.admin,
      email: 'admin@example.com',
      displayName: 'Admin',
      createdAt: Temporal.Instant.from('2024-01-01T00:00:00.000Z'),
      kind: 'admin' as const,
    },
    {
      id: seededUserIds.member,
      email: 'member@example.com',
      displayName: 'Member',
      createdAt: Temporal.Instant.from('2024-01-02T00:00:00.000Z'),
      kind: 'user' as const,
    },
    {
      id: seededUserIds.adminTwo,
      email: 'admin2@example.org',
      displayName: 'Admin Two',
      createdAt: Temporal.Instant.from('2024-01-03T00:00:00.000Z'),
      kind: 'admin' as const,
    },
    {
      id: seededUserIds.reader,
      email: 'reader@example.com',
      displayName: 'Reader',
      createdAt: Temporal.Instant.from('2024-01-04T00:00:00.000Z'),
      kind: 'user' as const,
    },
  ];

  for (const user of users) {
    await runtime.execute(db.user.insert([user]).build());
  }

  const posts = [
    {
      id: seededPostIds.older,
      title: 'Older post',
      userId: seededUserIds.admin,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-01-01T10:00:00.000Z'),
    },
    {
      id: seededPostIds.newer,
      title: 'Newer post',
      userId: seededUserIds.admin,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-01-02T10:00:00.000Z'),
    },
    {
      id: seededPostIds.memberNote,
      title: 'Other user note',
      userId: seededUserIds.member,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-01-03T10:00:00.000Z'),
    },
    {
      id: seededPostIds.adminDeepDive,
      title: 'Admin deep dive post',
      userId: seededUserIds.adminTwo,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-01-04T10:00:00.000Z'),
    },
    {
      id: seededPostIds.adminZebra,
      title: 'Zebra post note',
      userId: seededUserIds.adminTwo,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-01-05T10:00:00.000Z'),
    },
  ];

  for (const post of posts) {
    await runtime.execute(db.post.insert([post]).build());
  }
}

const seededTag = { id: '30000000-0000-0000-0000-000000000001', label: 'orm' };

async function tagAdminDeepDive(runtime: ClientRuntime): Promise<void> {
  const db = sql({ context, rawCodecInferer: { inferCodec: () => 'pg/text' } }).public;
  await runtime.execute(db.tag.insert([seededTag]).build());
  await runtime.execute(
    db.post_tag.insert([{ postId: seededPostIds.adminDeepDive, tagId: seededTag.id }]).build(),
  );
}

async function seedEmbeddingPosts(runtime: ClientRuntime): Promise<void> {
  const db = sql({ context, rawCodecInferer: { inferCodec: () => 'pg/text' } }).public;
  const posts = [
    {
      id: embeddingPostIds.reference,
      title: 'Reference post',
      userId: seededUserIds.admin,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-02-01T10:00:00.000Z'),
      embedding: makeVector([1, 0, 0]),
    },
    {
      id: embeddingPostIds.similar1,
      title: 'Very similar post',
      userId: seededUserIds.member,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-02-02T10:00:00.000Z'),
      embedding: makeVector([0.95, 0.05, 0]),
    },
    {
      id: embeddingPostIds.similar2,
      title: 'Somewhat similar post',
      userId: seededUserIds.adminTwo,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-02-03T10:00:00.000Z'),
      embedding: makeVector([0.7, 0.3, 0]),
    },
    {
      id: embeddingPostIds.dissimilar,
      title: 'Dissimilar post',
      userId: seededUserIds.admin,
      priority: Priority.members.Low,
      createdAt: Temporal.Instant.from('2024-02-04T10:00:00.000Z'),
      embedding: makeVector([-0.5, -0.5, 0]),
    },
  ];

  for (const post of posts) {
    await runtime.execute(db.post.insert([post]).build());
  }
}

// Seeds polymorphic `Task` rows (Bug / Feature variants) for the admin and
// member users via the ORM client's variant scopes, which auto-inject the
// discriminator and transactionally write the base + variant tables. The
// other seeded users own no tasks, so their included `tasks` come back empty.
// Ids are client-generated (`@onCreate(uuid())`); the created rows are returned
// so the assertions can key on the same ids.
async function seedOrmClientTasks(orm: DemoOrm): Promise<SeededTaskIds> {
  const adminBug = await orm.Task.bugs().create({
    userId: seededUserIds.admin,
    title: 'Login crashes on Safari',
    severity: 'critical',
    stepsToRepro: 'Open Safari → click "Sign in" → blank white screen',
    createdAt: Temporal.Instant.from('2024-03-01T00:00:00.000Z'),
  });
  const adminFeature = await orm.Task.features().create({
    userId: seededUserIds.admin,
    title: 'Dark mode',
    priority: 'P1',
    targetRelease: 'v2.0',
    createdAt: Temporal.Instant.from('2024-03-02T00:00:00.000Z'),
  });
  const memberBug = await orm.Task.bugs().create({
    userId: seededUserIds.member,
    title: 'Typo on pricing page',
    severity: 'low',
    stepsToRepro: 'Visit /pricing → "recieve" should be "receive"',
    createdAt: Temporal.Instant.from('2024-03-03T00:00:00.000Z'),
  });
  const memberFeature = await orm.Task.features().create({
    userId: seededUserIds.member,
    title: 'Slack integration',
    priority: 'P0',
    targetRelease: 'v2.0',
    createdAt: Temporal.Instant.from('2024-03-04T00:00:00.000Z'),
  });

  return {
    adminBug: adminBug.id,
    adminFeature: adminFeature.id,
    memberBug: memberBug.id,
    memberFeature: memberFeature.id,
  };
}

describe('ORM client integration examples', () => {
  it(
    'ormClientGetUsers returns limited rows',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const users = await ormClientGetUsers(1, orm);

          expect(users).toHaveLength(1);
          expect(users[0]).toMatchObject({
            id: expect.any(String),
            email: expect.any(String),
            kind: expect.any(String),
          });
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetAdminUsers returns only admin rows',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const users = await ormClientGetAdminUsers(10, orm);

          expect(users).toHaveLength(2);
          expect(users.every((user) => user.kind === 'admin')).toBe(true);
          expect(users.map((user) => user.id).sort()).toEqual([
            seededUserIds.admin,
            seededUserIds.adminTwo,
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientFindUserByEmail returns a matching user and null for unknown email',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const user = await ormClientFindUserByEmail('member@example.com', orm);
          const missing = await ormClientFindUserByEmail('missing@example.com', orm);

          expect(user).toMatchObject({
            email: 'member@example.com',
            kind: 'user',
          });
          expect(user!.id).toBe(seededUserIds.member);
          expect(missing).toBeNull();
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientFindUserById uses shorthand first({ id })',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const user = await ormClientFindUserById(seededUserIds.admin, orm);
          const missing = await ormClientFindUserById('00000000-0000-0000-0000-000000000099', orm);

          expect(user!.id).toBe(seededUserIds.admin);
          expect(missing).toBeNull();
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientCreateUser and ormClientUpdateUserEmail run create()/updateFirst() terminal methods',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { orm, close } = await getRuntime(connectionString);

        try {
          const created = await ormClientCreateUser(
            {
              id: '00000000-0000-0000-0000-000000000099',
              email: 'created@example.com',
              displayName: 'Created User',
              kind: 'user',
              createdAt: Temporal.Instant.from('2024-02-01T00:00:00.000Z'),
            },
            orm,
          );
          const updated = await ormClientUpdateUserEmail(
            '00000000-0000-0000-0000-000000000099',
            'updated@example.com',
            orm,
          );

          expect(created).toEqual({
            id: '00000000-0000-0000-0000-000000000099',
            email: 'created@example.com',
            kind: 'user',
          });
          expect(updated).toEqual({
            id: '00000000-0000-0000-0000-000000000099',
            email: 'updated@example.com',
            kind: 'user',
          });
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientCreateUserWithAddress creates a user with an embedded Address value object',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { orm, close } = await getRuntime(connectionString);

        try {
          const address = {
            street: '789 Elm Blvd',
            city: 'Austin',
            zip: '73301',
            country: 'US',
          };
          const created = await ormClientCreateUserWithAddress(
            {
              id: '00000000-0000-0000-0000-000000000088',
              email: 'addressed@example.com',
              displayName: 'Addressed User',
              kind: 'user',
              createdAt: Temporal.Instant.from('2024-02-01T00:00:00.000Z'),
              address,
            },
            orm,
          );

          expect(created).toMatchObject({
            id: '00000000-0000-0000-0000-000000000088',
            email: 'addressed@example.com',
            kind: 'user',
            address,
          });

          const fetched = await ormClientGetUsers(10, orm);
          const found = fetched.find((u) => u.id === '00000000-0000-0000-0000-000000000088');
          expect(found?.address).toEqual(address);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientAggregateUsers computes aggregate() totals',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const aggregates = await ormClientAggregateUsers(orm);

          expect(aggregates).toEqual({
            totalUsers: 4,
            adminUsers: 2,
          });
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUserPosts returns scoped posts in descending createdAt order',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const posts = await ormClientGetUserPosts(seededUserIds.admin, 10, orm);

          expect(posts.map((post) => post.id)).toEqual([seededPostIds.newer, seededPostIds.older]);
          expect(posts.every((post) => post.userId === seededUserIds.admin)).toBe(true);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ownedBy filters any model with a userId with the plan of the same where written inline',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const plans: unknown[] = [];
        const { runtime, orm, close } = await getRuntimeWithMiddleware(connectionString, [
          {
            name: 'plans',
            familyId: 'sql',
            async activityStarted(activity) {
              if (activity.kind === 'statement') plans.push(activity.plan);
            },
          },
        ]);

        try {
          await seedOrmClientData(runtime);
          plans.length = 0;
          const inline = await orm.Post.where((post) => post.userId.eq(seededUserIds.admin))
            .select('id', 'userId')
            .orderBy((post) => post.id.asc())
            .all();
          const scoped = await orm.Post.with(ownedBy(seededUserIds.admin))
            .select('id', 'userId')
            .orderBy((post) => post.id.asc())
            .all();

          expect(scoped).toEqual([
            { id: seededPostIds.older, userId: seededUserIds.admin },
            { id: seededPostIds.newer, userId: seededUserIds.admin },
          ]);
          expect(scoped).toEqual(inline);
          const [inlinePlan, scopedPlan] = plans;
          expect(scopedPlan).toBeDefined();
          expect(scopedPlan).toEqual(inlinePlan);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetDashboardUsers composes compound filters with select and include',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const users = await ormClientGetDashboardUsers('example.com', 'post', 10, 1, orm);

          expect(users.map((user) => user.id)).toEqual([
            seededUserIds.adminTwo,
            seededUserIds.admin,
          ]);
          expect(users.map((user) => user.kind)).toEqual(['admin', 'admin']);
          expect(users.map((user) => user.posts.map((post) => post.id))).toEqual([
            [seededPostIds.adminZebra],
            [seededPostIds.newer],
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetPostFeed returns posts with projected to-one include payloads',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const posts = await ormClientGetPostFeed('post', 3, orm);

          expect(posts.map((post) => post.id)).toEqual([
            seededPostIds.adminZebra,
            seededPostIds.adminDeepDive,
            seededPostIds.newer,
          ]);
          expect(posts.every((post) => 'embedding' in post === false)).toBe(true);
          expect(posts.map((post) => post.user!.id)).toEqual([
            seededUserIds.adminTwo,
            seededUserIds.adminTwo,
            seededUserIds.admin,
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetRecentPosts filters with a scope for any model, orders by a request field and shapes summaries',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          await tagAdminDeepDive(runtime);
          const since = Temporal.Instant.from('2024-01-03T00:00:00.000Z');
          const posts = await ormClientGetRecentPosts(since, 'title', 'asc', 10, orm);

          expect(posts.map((post) => ({ ...post, createdAt: post.createdAt.toString() }))).toEqual([
            {
              id: seededPostIds.adminDeepDive,
              title: 'Admin deep dive post',
              createdAt: '2024-01-04T10:00:00Z',
              tags: [seededTag],
            },
            {
              id: seededPostIds.memberNote,
              title: 'Other user note',
              createdAt: '2024-01-03T10:00:00Z',
              tags: [],
            },
            {
              id: seededPostIds.adminZebra,
              title: 'Zebra post note',
              createdAt: '2024-01-05T10:00:00Z',
              tags: [],
            },
          ]);

          const newestFirst = await ormClientGetRecentPosts(since, 'createdAt', 'desc', 10, orm);
          expect(newestFirst.map((post) => post.id)).toEqual([
            seededPostIds.adminZebra,
            seededPostIds.adminDeepDive,
            seededPostIds.memberNote,
          ]);

          await expect(
            ormClientGetRecentPosts(since, 'embedding', 'asc', 10, orm),
          ).rejects.toMatchObject({
            code: 'ORM.ARGUMENT_INVALID',
            message: 'Cannot order Post by "embedding"',
          });
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetFilteredPosts applies each filter only when the input names it',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          await tagAdminDeepDive(runtime);
          const listIds = async (input: Parameters<typeof ormClientGetFilteredPosts>[0]) =>
            (await ormClientGetFilteredPosts(input, 10, orm)).map((post) => post.id);

          const byAuthor = await ormClientGetFilteredPosts(
            { userId: seededUserIds.adminTwo },
            10,
            orm,
          );
          expect(
            byAuthor.map((post) => ({ ...post, createdAt: post.createdAt.toString() })),
          ).toEqual([
            {
              id: seededPostIds.adminZebra,
              title: 'Zebra post note',
              createdAt: '2024-01-05T10:00:00Z',
              tags: [],
            },
            {
              id: seededPostIds.adminDeepDive,
              title: 'Admin deep dive post',
              createdAt: '2024-01-04T10:00:00Z',
              tags: [seededTag],
            },
          ]);

          expect(await listIds({})).toEqual([
            seededPostIds.adminZebra,
            seededPostIds.adminDeepDive,
            seededPostIds.memberNote,
            seededPostIds.newer,
            seededPostIds.older,
          ]);
          expect(
            await listIds({ before: Temporal.Instant.from('2024-01-03T00:00:00.000Z') }),
          ).toEqual([seededPostIds.newer, seededPostIds.older]);
          expect(
            await listIds({
              userId: seededUserIds.admin,
              before: Temporal.Instant.from('2024-01-02T00:00:00.000Z'),
            }),
          ).toEqual([seededPostIds.older]);
          expect(
            await listIds({ before: Temporal.Instant.from('2024-01-02T10:00:00.000Z') }),
          ).toEqual([seededPostIds.older]);
          expect((await ormClientGetFilteredPosts({}, 2, orm)).map((post) => post.id)).toEqual([
            seededPostIds.adminZebra,
            seededPostIds.adminDeepDive,
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetRecentUsers applies the same scope to users and their included posts',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          await tagAdminDeepDive(runtime);
          const since = Temporal.Instant.from('2024-01-02T00:00:00.000Z');
          const users = await ormClientGetRecentUsers(since, 10, orm);

          expect(
            users.map((user) => ({
              ...user,
              posts: user.posts.map((post) => ({ ...post, createdAt: post.createdAt.toString() })),
            })),
          ).toEqual([
            {
              id: seededUserIds.member,
              email: 'member@example.com',
              posts: [
                {
                  id: seededPostIds.memberNote,
                  title: 'Other user note',
                  createdAt: '2024-01-03T10:00:00Z',
                  tags: [],
                },
              ],
            },
            {
              id: seededUserIds.adminTwo,
              email: 'admin2@example.org',
              posts: [
                {
                  id: seededPostIds.adminDeepDive,
                  title: 'Admin deep dive post',
                  createdAt: '2024-01-04T10:00:00Z',
                  tags: [seededTag],
                },
                {
                  id: seededPostIds.adminZebra,
                  title: 'Zebra post note',
                  createdAt: '2024-01-05T10:00:00Z',
                  tags: [],
                },
              ],
            },
            { id: seededUserIds.reader, email: 'reader@example.com', posts: [] },
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUserTaskBoard includes the polymorphic tasks relation in its full default per-variant shape',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const taskIds = await seedOrmClientTasks(orm);
          const board = await ormClientGetUserTaskBoard(10, orm);

          // newestFirst() orders users by createdAt desc: reader, adminTwo,
          // member, admin. Only admin and member own tasks. The include takes
          // the default projection, so each task row carries its full default
          // shape — the shared Task columns plus the columns of whichever
          // variant the discriminator selects (Bug: severity/stepsToRepro,
          // Feature: priority/targetRelease) — all from one include.
          expect(board).toEqual([
            { id: seededUserIds.reader, displayName: 'Reader', kind: 'user', tasks: [] },
            { id: seededUserIds.adminTwo, displayName: 'Admin Two', kind: 'admin', tasks: [] },
            {
              id: seededUserIds.member,
              displayName: 'Member',
              kind: 'user',
              tasks: [
                {
                  id: taskIds.memberBug,
                  title: 'Typo on pricing page',
                  description: null,
                  status: 'open',
                  type: 'bug',
                  userId: seededUserIds.member,
                  createdAt: Temporal.Instant.from('2024-03-03T00:00:00.000Z'),
                  severity: 'low',
                  stepsToRepro: 'Visit /pricing → "recieve" should be "receive"',
                },
                {
                  id: taskIds.memberFeature,
                  title: 'Slack integration',
                  description: null,
                  status: 'open',
                  type: 'feature',
                  userId: seededUserIds.member,
                  createdAt: Temporal.Instant.from('2024-03-04T00:00:00.000Z'),
                  priority: 'P0',
                  targetRelease: 'v2.0',
                },
              ],
            },
            {
              id: seededUserIds.admin,
              displayName: 'Admin',
              kind: 'admin',
              tasks: [
                {
                  id: taskIds.adminBug,
                  title: 'Login crashes on Safari',
                  description: null,
                  status: 'open',
                  type: 'bug',
                  userId: seededUserIds.admin,
                  createdAt: Temporal.Instant.from('2024-03-01T00:00:00.000Z'),
                  severity: 'critical',
                  stepsToRepro: 'Open Safari → click "Sign in" → blank white screen',
                },
                {
                  id: taskIds.adminFeature,
                  title: 'Dark mode',
                  description: null,
                  status: 'open',
                  type: 'feature',
                  userId: seededUserIds.admin,
                  createdAt: Temporal.Instant.from('2024-03-02T00:00:00.000Z'),
                  priority: 'P1',
                  targetRelease: 'v2.0',
                },
              ],
            },
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUserBugTriage narrows the include to Bug, filters by severity, and returns the full default Bug shape',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const taskIds = await seedOrmClientTasks(orm);
          const triage = await ormClientGetUserBugTriage('critical', 10, orm);

          // Users ordered by displayName asc; only admin owns a critical bug,
          // and only Bug variant rows survive the variant narrowing. The
          // include takes the default projection, so the surviving row carries
          // its full default Bug shape (shared Task columns + Bug columns).
          expect(triage).toEqual([
            {
              id: seededUserIds.admin,
              displayName: 'Admin',
              tasks: [
                {
                  id: taskIds.adminBug,
                  title: 'Login crashes on Safari',
                  description: null,
                  status: 'open',
                  type: 'bug',
                  userId: seededUserIds.admin,
                  createdAt: Temporal.Instant.from('2024-03-01T00:00:00.000Z'),
                  severity: 'critical',
                  stepsToRepro: 'Open Safari → click "Sign in" → blank white screen',
                },
              ],
            },
            { id: seededUserIds.adminTwo, displayName: 'Admin Two', tasks: [] },
            { id: seededUserIds.member, displayName: 'Member', tasks: [] },
            { id: seededUserIds.reader, displayName: 'Reader', tasks: [] },
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetFeatureRoadmap narrows the include to Feature, filters by targetRelease, and returns the full default Feature shape',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const taskIds = await seedOrmClientTasks(orm);
          const roadmap = await ormClientGetFeatureRoadmap('v2.0', 10, orm);

          // Both admin and member have a Feature targeting v2.0; the
          // targetRelease filter reaches a column in the joined `feature`
          // table. The include takes the default projection, so each surviving
          // row carries its full default Feature shape (shared Task columns +
          // Feature columns).
          expect(roadmap).toEqual([
            {
              id: seededUserIds.admin,
              displayName: 'Admin',
              tasks: [
                {
                  id: taskIds.adminFeature,
                  title: 'Dark mode',
                  description: null,
                  status: 'open',
                  type: 'feature',
                  userId: seededUserIds.admin,
                  createdAt: Temporal.Instant.from('2024-03-02T00:00:00.000Z'),
                  priority: 'P1',
                  targetRelease: 'v2.0',
                },
              ],
            },
            { id: seededUserIds.adminTwo, displayName: 'Admin Two', tasks: [] },
            {
              id: seededUserIds.member,
              displayName: 'Member',
              tasks: [
                {
                  id: taskIds.memberFeature,
                  title: 'Slack integration',
                  description: null,
                  status: 'open',
                  type: 'feature',
                  userId: seededUserIds.member,
                  createdAt: Temporal.Instant.from('2024-03-04T00:00:00.000Z'),
                  priority: 'P0',
                  targetRelease: 'v2.0',
                },
              ],
            },
            { id: seededUserIds.reader, displayName: 'Reader', tasks: [] },
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUsersByIdCursor returns rows after cursor boundary',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const firstPage = await ormClientGetUsersByIdCursor(null, 2, orm);
          const secondPage = await ormClientGetUsersByIdCursor(seededUserIds.member, 2, orm);

          expect(firstPage.map((user) => user.id)).toEqual([
            seededUserIds.admin,
            seededUserIds.member,
          ]);
          expect(secondPage.map((user) => user.id)).toEqual([
            seededUserIds.adminTwo,
            seededUserIds.reader,
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetLatestUserPerKind returns one latest row per kind using distinctOn',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const users = await ormClientGetLatestUserPerKind(orm);

          expect(users).toHaveLength(2);
          expect(users.map((user) => user.id)).toEqual([
            seededUserIds.adminTwo,
            seededUserIds.reader,
          ]);
          expect(users.map((user) => user.kind)).toEqual(['admin', 'user']);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUserInsights returns per-user counts with latest related post',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const users = await ormClientGetUserInsights(4, orm);

          expect(users.map((user) => user.id)).toEqual([
            seededUserIds.reader,
            seededUserIds.adminTwo,
            seededUserIds.member,
            seededUserIds.admin,
          ]);

          expect(users.map((user) => user.posts.totalPosts)).toEqual([0, 2, 1, 2]);
          expect(users.map((user) => user.posts.latestPost.map((post) => post.id))).toEqual([
            [],
            [seededPostIds.adminZebra],
            [seededPostIds.memberNote],
            [seededPostIds.newer],
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUserKindBreakdown returns grouped user counts with having filter',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const atLeastTwo = await ormClientGetUserKindBreakdown(2, orm);
          const atLeastThree = await ormClientGetUserKindBreakdown(3, orm);

          expect(atLeastTwo).toEqual([
            { kind: 'admin', totalUsers: 2 },
            { kind: 'user', totalUsers: 2 },
          ]);
          expect(atLeastThree).toEqual([]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientUpsertUser updates existing row and inserts missing row',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const insertedId = '00000000-0000-0000-0000-000000000099';

          const updated = await ormClientUpsertUser(
            {
              id: seededUserIds.admin,
              email: 'admin-upserted@example.com',
              displayName: 'Admin Upserted',
              kind: 'admin',
            },
            orm,
          );
          const inserted = await ormClientUpsertUser(
            {
              id: insertedId,
              email: 'inserted-upsert@example.com',
              displayName: 'Inserted Upsert',
              kind: 'user',
              createdAt: Temporal.Instant.from('2024-02-01T00:00:00.000Z'),
            },
            orm,
          );

          expect(updated).toMatchObject({
            id: seededUserIds.admin,
            email: 'admin-upserted@example.com',
            kind: 'admin',
          });
          expect(inserted).toMatchObject({
            id: insertedId,
            email: 'inserted-upsert@example.com',
            kind: 'user',
          });
          expect(inserted.createdAt).toBeTruthy();

          const insertedUser = await ormClientFindUserById(insertedId, orm);
          expect(insertedUser).toMatchObject({
            id: insertedId,
            email: 'inserted-upsert@example.com',
            kind: 'user',
          });
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientDeleteUser removes a user by id',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          const before = await ormClientFindUserById(seededUserIds.reader, orm);
          expect(before).not.toBeNull();

          await ormClientDeleteUser(seededUserIds.reader, orm);

          const after = await ormClientFindUserById(seededUserIds.reader, orm);
          expect(after).toBeNull();
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUsersBackwardCursor returns rows before cursor in descending id order',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);

          const page = await ormClientGetUsersBackwardCursor(seededUserIds.reader, 2, orm);
          expect(page.map((user) => user.id)).toEqual([
            seededUserIds.adminTwo,
            seededUserIds.member,
          ]);

          const partialPage = await ormClientGetUsersBackwardCursor(seededUserIds.member, 10, orm);
          expect(partialPage.map((user) => user.id)).toEqual([seededUserIds.admin]);

          const emptyPage = await ormClientGetUsersBackwardCursor(seededUserIds.admin, 2, orm);
          expect(emptyPage).toHaveLength(0);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientFindSimilarPosts returns posts ordered by cosine distance with user include',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          await seedEmbeddingPosts(runtime);
          const results = await ormClientFindSimilarPosts(embeddingPostIds.reference, 10, orm);

          expect(results.map((r) => r.id)).toEqual([
            embeddingPostIds.similar1,
            embeddingPostIds.similar2,
          ]);
          expect(results.map((r) => r.user!.email)).toEqual([
            'member@example.com',
            'admin2@example.org',
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientSearchPostsByEmbedding returns posts within max cosine distance ordered by similarity',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          await seedEmbeddingPosts(runtime);
          const results = await ormClientSearchPostsByEmbedding(
            makeVector([1, 0, 0]),
            0.5,
            10,
            orm,
          );

          expect(results.map((r) => r.id)).toEqual([
            embeddingPostIds.reference,
            embeddingPostIds.similar1,
            embeddingPostIds.similar2,
          ]);
          expect(results.map((r) => Object.keys(r))).toEqual([
            ['id', 'title', 'userId'],
            ['id', 'title', 'userId'],
            ['id', 'title', 'userId'],
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientSearchPostsByTitle finds posts by full-text match on the title',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);

          const zebra = await ormClientSearchPostsByTitle('zebra', 10, orm);
          expect(zebra).toEqual([
            {
              id: seededPostIds.adminZebra,
              title: 'Zebra post note',
              userId: seededUserIds.adminTwo,
            },
          ]);

          const phrase = await ormClientSearchPostsByTitle('"deep dive"', 10, orm);
          expect(phrase.map((p) => p.id)).toEqual([seededPostIds.adminDeepDive]);

          const excluded = await ormClientSearchPostsByTitle('note -zebra', 10, orm);
          expect(excluded.map((p) => p.id)).toEqual([seededPostIds.memberNote]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientSearchPosts searches the title and the body, title matches first',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const { runtime, orm, close } = await getRuntime(connectionString);

        try {
          await seedOrmClientData(runtime);
          await orm.Post.where({ id: seededPostIds.memberNote }).updateFirst({
            body: 'A zebra crossed the road',
          });

          const zebra = await ormClientSearchPosts('zebra', 10, orm);
          expect(zebra).toEqual([
            { id: seededPostIds.adminZebra, title: 'Zebra post note', body: null },
            {
              id: seededPostIds.memberNote,
              title: 'Other user note',
              body: 'A zebra crossed the road',
            },
          ]);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  // ---------------------------------------------------------------------------
  // Cache middleware integration tests.
  //
  // The cache helpers under `src/orm-client/find-user-by-id-cached.ts` and
  // `src/orm-client/get-users-cached.ts` opt their reads into the
  // `@internal/middleware-cache` middleware via `cacheAnnotation(...)`.
  // The middleware short-circuits repeated executions of the same plan via
  // its `intercept.onQuery` handler, so a cache hit means the SQL driver is *not*
  // invoked again. We assert that contract by spying on `driver.queryAll`,
  // through which the PostgreSQL driver answers when it uses no cursor.
  // ---------------------------------------------------------------------------

  it(
    'ormClientFindUserByIdCached serves the second call from the cache (driver.queryAll not invoked again)',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const cache = createCacheMiddleware();
        const { runtime, orm, driver, close } = await getRuntimeWithMiddleware(connectionString, [
          cache,
        ]);

        try {
          await seedOrmClientData(runtime);

          // Spy *after* seeding so we don't count seed inserts.
          const driverQuerySpy = vi.spyOn(driver, 'queryAll');

          const first = await ormClientFindUserByIdCached(seededUserIds.admin, orm);
          const driverCallsAfterFirst = driverQuerySpy.mock.calls.length;
          expect(driverCallsAfterFirst).toBeGreaterThan(0);
          expect(first).toMatchObject({ id: seededUserIds.admin, kind: 'admin' });

          const second = await ormClientFindUserByIdCached(seededUserIds.admin, orm);
          // Cache hit: driver was not invoked again.
          expect(driverQuerySpy.mock.calls.length).toBe(driverCallsAfterFirst);
          expect(second).toEqual(first);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientUpdateUserEmailInvalidatingCache removes the cached lookup once the update commits',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const cache = createCacheMiddleware();
        const { runtime, orm, driver, close } = await getRuntimeWithMiddleware(connectionString, [
          cache,
        ]);

        try {
          await seedOrmClientData(runtime);
          await ormClientFindUserByIdCached(seededUserIds.admin, orm);

          await ormClientUpdateUserEmailInvalidatingCache(
            seededUserIds.admin,
            'admin-renamed@example.com',
            orm,
          );
          const driverQuerySpy = vi.spyOn(driver, 'queryAll');
          const after = await ormClientFindUserByIdCached(seededUserIds.admin, orm);

          expect({
            email: after?.email,
            sentStatement: driverQuerySpy.mock.calls.length > 0,
          }).toEqual({ email: 'admin-renamed@example.com', sentStatement: true });
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientFindUserByIdCached forceRefresh: true bypasses the cache (bypass annotation)',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const cache = createCacheMiddleware();
        const { runtime, orm, driver, close } = await getRuntimeWithMiddleware(connectionString, [
          cache,
        ]);

        try {
          await seedOrmClientData(runtime);
          const driverQuerySpy = vi.spyOn(driver, 'queryAll');

          // Prime the cache.
          await ormClientFindUserByIdCached(seededUserIds.admin, orm);
          const callsAfterFirst = driverQuerySpy.mock.calls.length;

          // Same query but bypassed — should hit the driver again.
          await ormClientFindUserByIdCached(seededUserIds.admin, orm, {
            forceRefresh: true,
          });
          expect(driverQuerySpy.mock.calls.length).toBeGreaterThan(callsAfterFirst);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUsersCached serves the second call from cache; different limits land in distinct slots',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const cache = createCacheMiddleware();
        const { runtime, orm, driver, close } = await getRuntimeWithMiddleware(connectionString, [
          cache,
        ]);

        try {
          await seedOrmClientData(runtime);
          const driverQuerySpy = vi.spyOn(driver, 'queryAll');

          const first = await ormClientGetUsersCached(2, orm);
          const callsAfterFirst = driverQuerySpy.mock.calls.length;
          expect(first).toHaveLength(2);

          const second = await ormClientGetUsersCached(2, orm);
          // Same plan: cache hit, driver not invoked.
          expect(driverQuerySpy.mock.calls.length).toBe(callsAfterFirst);
          expect(second).toEqual(first);

          // Different plan (different limit → different params → different
          // identity key): cache miss, driver invoked.
          await ormClientGetUsersCached(3, orm);
          expect(driverQuerySpy.mock.calls.length).toBeGreaterThan(callsAfterFirst);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'ormClientGetUsersCached supports an explicit cache key for sharing entries across plans',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        await initTestDatabase({ connection: connectionString, contract });
        const cache = createCacheMiddleware();
        const { runtime, orm, driver, close } = await getRuntimeWithMiddleware(connectionString, [
          cache,
        ]);

        try {
          await seedOrmClientData(runtime);
          const driverQuerySpy = vi.spyOn(driver, 'queryAll');

          // Prime the cache under an explicit key.
          const first = await ormClientGetUsersCached(2, orm, { key: 'user-list:demo' });
          const callsAfterFirst = driverQuerySpy.mock.calls.length;
          expect(callsAfterFirst).toBeGreaterThan(0);
          expect(first).toHaveLength(2);

          // Different limit (→ different identity key) but same explicit
          // key: the entry is shared. The cache middleware uses the
          // supplied key verbatim and serves the previously buffered
          // rows even though the underlying SQL has changed. (Two-row
          // rows from the first call — the explicit key takes precedence
          // over the canonical identity key.)
          const second = await ormClientGetUsersCached(5, orm, { key: 'user-list:demo' });
          expect(driverQuerySpy.mock.calls.length).toBe(callsAfterFirst);
          expect(second).toEqual(first);
        } finally {
          await close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );
});
